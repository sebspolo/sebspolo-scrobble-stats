// Explorer state -> parameterized SQL.
import type { Value } from './db';

export type FieldType = 'text' | 'int' | 'enum' | 'date' | 'bool';

export interface FieldDef {
  id: string;
  label: string;
  type: FieldType;
  sql: string; // column expression
  options?: { value: number | string; label: string }[];
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export const FIELDS: FieldDef[] = [
  { id: 'artist', label: 'Artist', type: 'text', sql: 'artist' },
  { id: 'track', label: 'Track', type: 'text', sql: 'track' },
  { id: 'album', label: 'Album', type: 'text', sql: 'album' },
  { id: 'year', label: 'Year', type: 'int', sql: 'year' },
  { id: 'month', label: 'Month', type: 'enum', sql: 'month', options: MONTHS.map((l, i) => ({ value: i + 1, label: l })) },
  { id: 'weekday', label: 'Weekday', type: 'enum', sql: 'weekday', options: WEEKDAYS.map((l, i) => ({ value: i + 1, label: l })) },
  { id: 'hour', label: 'Hour of day', type: 'int', sql: 'hour' },
  {
    id: 'daypart',
    label: 'Part of day',
    type: 'enum',
    sql: 'daypart',
    options: [
      { value: 'night', label: 'Night (0–6)' },
      { value: 'morning', label: 'Morning (6–12)' },
      { value: 'afternoon', label: 'Afternoon (12–18)' },
      { value: 'evening', label: 'Evening (18–24)' },
    ],
  },
  { id: 'is_night', label: 'Night (20:00–06:00)', type: 'bool', sql: 'is_night' },
  { id: 'day', label: 'Date', type: 'date', sql: 'day' },
  { id: 'day_of_month', label: 'Day of month', type: 'int', sql: 'day_of_month' },
  { id: 'iso_week', label: 'Week of year', type: 'int', sql: 'iso_week' },
  { id: 'session_pos', label: 'Position in session', type: 'int', sql: 'session_pos' },
];

export const fieldById = (id: string) => FIELDS.find((f) => f.id === id)!;

export const OPS: Record<FieldType, { id: string; label: string }[]> = {
  text: [
    { id: 'contains', label: 'contains' },
    { id: 'not_contains', label: "doesn't contain" },
    { id: 'eq', label: 'is' },
    { id: 'neq', label: 'is not' },
    { id: 'starts', label: 'starts with' },
    { id: 'ends', label: 'ends with' },
    { id: 'regex', label: 'matches regex' },
  ],
  int: [
    { id: 'eq', label: '=' },
    { id: 'neq', label: '≠' },
    { id: 'gte', label: '≥' },
    { id: 'lte', label: '≤' },
    { id: 'between', label: 'between' },
  ],
  enum: [
    { id: 'in', label: 'is any of' },
    { id: 'not_in', label: 'is none of' },
  ],
  date: [
    { id: 'gte', label: 'on or after' },
    { id: 'lte', label: 'on or before' },
    { id: 'between', label: 'between' },
  ],
  bool: [
    { id: 'true', label: 'yes' },
    { id: 'false', label: 'no' },
  ],
};

export interface Filter {
  field: string;
  op: string;
  value: string; // text / number / date; for between "a..b"; for enum comma-separated values
}

export type GroupBy = 'none' | 'track' | 'album' | 'artist' | 'year' | 'month' | 'weekday' | 'hour' | 'day' | 'week' | 'session' | 'all';

export const GROUPS: { id: GroupBy; label: string }[] = [
  { id: 'none', label: 'Scrobbles (no grouping)' },
  { id: 'track', label: 'Track' },
  { id: 'album', label: 'Album' },
  { id: 'artist', label: 'Artist' },
  { id: 'year', label: 'Year' },
  { id: 'month', label: 'Month (calendar)' },
  { id: 'week', label: 'Week' },
  { id: 'day', label: 'Day' },
  { id: 'weekday', label: 'Weekday' },
  { id: 'hour', label: 'Hour of day' },
  { id: 'session', label: 'Listening session' },
  { id: 'all', label: 'Everything (one row)' },
];

export interface WindowSpec {
  size: number;
  unit: 'days' | 'hours';
}

export interface ExploreState {
  filters: Filter[];
  group: GroupBy;
  window: WindowSpec | null; // "best N-day stretch" per group
  sort: string; // column name
  desc: boolean;
  page: number;
}

export const DEFAULT_STATE: ExploreState = { filters: [], group: 'none', window: null, sort: 'played_at', desc: true, page: 0 };

export function whereClause(filters: Filter[]): { sql: string; params: Value[] } {
  const parts: string[] = [];
  const params: Value[] = [];
  for (const f of filters) {
    const def = FIELDS.find((d) => d.id === f.field);
    if (!def) continue;
    const col = def.sql;
    const v = f.value.trim();
    if (def.type === 'bool') {
      parts.push(f.op === 'false' ? `NOT ${col}` : col);
      continue;
    }
    if (v === '') continue;
    if (def.type === 'text') {
      const lc = `lower(${col})`;
      switch (f.op) {
        case 'contains': parts.push(`contains(${lc}, lower(?))`); break;
        case 'not_contains': parts.push(`NOT contains(${lc}, lower(?))`); break;
        case 'eq': parts.push(`${lc} = lower(?)`); break;
        case 'neq': parts.push(`${lc} <> lower(?)`); break;
        case 'starts': parts.push(`starts_with(${lc}, lower(?))`); break;
        case 'ends': parts.push(`suffix(${lc}, lower(?))`); break;
        case 'regex': parts.push(`regexp_matches(${col}, ?, 'i')`); break;
        default: continue;
      }
      params.push(v);
      continue;
    }
    if (def.type === 'enum') {
      const vals = v.split(',').filter(Boolean);
      if (!vals.length) continue;
      const isNum = typeof def.options?.[0]?.value === 'number';
      parts.push(`${f.op === 'not_in' ? 'NOT ' : ''}${col} IN (${vals.map(() => '?').join(', ')})`);
      for (const x of vals) params.push(isNum ? Number(x) : x);
      continue;
    }
    // int / date
    const cast = def.type === 'date' ? '?::DATE' : '?';
    const conv = (x: string): Value => (def.type === 'date' ? x : Number(x));
    if (f.op === 'between') {
      const [a, b] = v.split('..').map((s) => s.trim());
      if (!a || !b) continue;
      parts.push(`${col} BETWEEN ${cast} AND ${cast}`);
      params.push(conv(a), conv(b));
    } else {
      const sym = { eq: '=', neq: '<>', gte: '>=', lte: '<=' }[f.op];
      if (!sym) continue;
      parts.push(`${col} ${sym} ${cast}`);
      params.push(conv(v));
    }
  }
  return { sql: parts.length ? `WHERE ${parts.join(' AND ')}` : '', params };
}

interface GroupSpec {
  key: string; // SQL expression identifying the group
  select: string[]; // display columns (aggregated)
  defaultSort: string;
  defaultDesc: boolean;
  /** filter to drill into a group from a result row */
  drill?: (row: Record<string, Value>) => Filter[];
}

const GROUP_SPECS: Record<Exclude<GroupBy, 'none'>, GroupSpec> = {
  track: {
    key: 'track_key',
    select: ['mode(track) AS track', 'mode(artist) AS artist'],
    defaultSort: 'plays',
    defaultDesc: true,
    drill: (r) => [
      { field: 'artist', op: 'eq', value: String(r.artist) },
      { field: 'track', op: 'eq', value: String(r.track) },
    ],
  },
  album: {
    key: 'album_key',
    select: ['mode(album) AS album', 'mode(artist) AS artist', 'count(DISTINCT track_key)::INTEGER AS tracks'],
    defaultSort: 'plays',
    defaultDesc: true,
    drill: (r) => [
      { field: 'artist', op: 'eq', value: String(r.artist) },
      { field: 'album', op: 'eq', value: String(r.album) },
    ],
  },
  artist: {
    key: 'artist_key',
    select: ['mode(artist) AS artist', 'count(DISTINCT track_key)::INTEGER AS tracks'],
    defaultSort: 'plays',
    defaultDesc: true,
    drill: (r) => [{ field: 'artist', op: 'eq', value: String(r.artist) }],
  },
  year: { key: 'year', select: ['year', 'count(DISTINCT artist_key)::INTEGER AS artists'], defaultSort: 'year', defaultDesc: true, drill: (r) => [{ field: 'year', op: 'eq', value: String(r.year) }] },
  month: {
    key: 'month',
    select: ['month', 'any_value(month_name) AS month_name'],
    defaultSort: 'month',
    defaultDesc: false,
    drill: (r) => [{ field: 'month', op: 'in', value: String(r.month) }],
  },
  week: {
    key: 'week_start',
    select: ['week_start', 'count(DISTINCT artist_key)::INTEGER AS artists'],
    defaultSort: 'week_start',
    defaultDesc: true,
    drill: (r) => [{ field: 'day', op: 'between', value: `${r.week_start}..${addDays(String(r.week_start), 6)}` }],
  },
  day: {
    key: 'day',
    select: ['day', 'any_value(weekday_name) AS weekday', 'count(DISTINCT artist_key)::INTEGER AS artists'],
    defaultSort: 'day',
    defaultDesc: true,
    drill: (r) => [{ field: 'day', op: 'between', value: `${r.day}..${r.day}` }],
  },
  weekday: {
    key: 'weekday',
    select: ['weekday', 'any_value(weekday_name) AS weekday_name'],
    defaultSort: 'weekday',
    defaultDesc: false,
    drill: (r) => [{ field: 'weekday', op: 'in', value: String(r.weekday) }],
  },
  hour: { key: 'hour', select: ['hour'], defaultSort: 'hour', defaultDesc: false, drill: (r) => [{ field: 'hour', op: 'eq', value: String(r.hour) }] },
  session: {
    key: 'session_id',
    select: [
      'session_id',
      "strftime(min(played_at), '%Y-%m-%d %H:%M') AS started",
      '((max(uts) - min(uts)) / 60)::INTEGER AS minutes',
      'count(DISTINCT artist_key)::INTEGER AS artists',
    ],
    defaultSort: 'plays',
    defaultDesc: true,
  },
  all: { key: "'all'", select: ["'Everything' AS scope", 'count(DISTINCT artist_key)::INTEGER AS artists', 'count(DISTINCT track_key)::INTEGER AS tracks'], defaultSort: 'plays', defaultDesc: true },
};

export function addDays(iso: string, n: number) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function groupSpec(g: GroupBy) {
  return g === 'none' ? null : GROUP_SPECS[g];
}

export function defaultSortFor(g: GroupBy, window: WindowSpec | null): { sort: string; desc: boolean } {
  if (g === 'none') return { sort: 'played_at', desc: true };
  if (window) return { sort: 'peak', desc: true };
  const s = GROUP_SPECS[g];
  return { sort: s.defaultSort, desc: s.defaultDesc };
}

export const PAGE_ROWS = 100;

const RAW_COLUMNS = [
  "strftime(played_at, '%Y-%m-%d %H:%M') AS played_at",
  'artist',
  'track',
  'album',
  'weekday_name AS weekday',
  'session_id AS session',
  'session_pos AS pos',
  'n',
];

/** Build the data query and a count query for the current explorer state. */
export function buildQuery(s: ExploreState): { sql: string; countSql: string; params: Value[] } {
  const w = whereClause(s.filters);
  const dir = s.desc ? 'DESC' : 'ASC';
  const limit = `LIMIT ${PAGE_ROWS} OFFSET ${s.page * PAGE_ROWS}`;
  const sortCol = `"${s.sort.replace(/"/g, '')}"`;

  if (s.group === 'none') {
    // played_at is formatted; sort by n for chronological order
    const order = s.sort === 'played_at' ? `n ${dir}` : `${sortCol} ${dir} NULLS LAST, n DESC`;
    return {
      sql: `SELECT ${RAW_COLUMNS.join(', ')} FROM scrobbles ${w.sql} ORDER BY ${order} ${limit}`,
      countSql: `SELECT count(*)::INTEGER AS c FROM scrobbles ${w.sql}`,
      params: w.params,
    };
  }

  const g = GROUP_SPECS[s.group];
  const base = `
    SELECT ${g.key} AS gkey, ${g.select.join(', ')},
      count(*)::INTEGER AS plays,
      count(DISTINCT day)::INTEGER AS days_played,
      strftime(min(played_at), '%Y-%m-%d') AS first_played,
      strftime(max(played_at), '%Y-%m-%d') AS last_played
    FROM f GROUP BY gkey`;

  let windowCte = '';
  let windowJoin = '';
  let windowCols = '';
  if (s.window && s.window.size > 0) {
    const size = Math.floor(s.window.size);
    if (s.window.unit === 'days') {
      // calendar days: sum of daily counts over the trailing N days, per group
      windowCte = `,
      daily AS (SELECT ${g.key} AS gkey, day_num, count(*) AS c FROM f GROUP BY ALL),
      rolled AS (
        SELECT gkey, day_num,
          sum(c) OVER (PARTITION BY gkey ORDER BY day_num RANGE BETWEEN ${size - 1} PRECEDING AND CURRENT ROW) AS wc
        FROM daily),
      best AS (SELECT gkey, max(wc)::INTEGER AS peak, arg_max(day_num, wc) AS end_day FROM rolled GROUP BY gkey)`;
      windowCols = `, best.peak,
        strftime(make_date(1970,1,1) + (best.end_day - ${size - 1})::INTEGER, '%Y-%m-%d') AS window_start,
        strftime(make_date(1970,1,1) + best.end_day::INTEGER, '%Y-%m-%d') AS window_end`;
    } else {
      // exact rolling window: N hours ending at each scrobble
      const secs = size * 3600 - 1;
      windowCte = `,
      rolled AS (
        SELECT ${g.key} AS gkey, played_at,
          count(*) OVER w AS wc, min(played_at) OVER w AS ws
        FROM f
        WINDOW w AS (PARTITION BY ${g.key} ORDER BY uts RANGE BETWEEN ${secs} PRECEDING AND CURRENT ROW)),
      best AS (SELECT gkey, max(wc)::INTEGER AS peak, arg_max(ws, wc) AS ws, arg_max(played_at, wc) AS we FROM rolled GROUP BY gkey)`;
      windowCols = `, best.peak,
        strftime(best.ws, '%Y-%m-%d %H:%M') AS window_start,
        strftime(best.we, '%Y-%m-%d %H:%M') AS window_end`;
    }
    windowJoin = 'JOIN best USING (gkey)';
  }

  const sql = `
    WITH f AS (SELECT * FROM scrobbles ${w.sql}),
    agg AS (${base})${windowCte}
    SELECT agg.* EXCLUDE (gkey)${windowCols}
    FROM agg ${windowJoin}
    ORDER BY ${sortCol} ${dir} NULLS LAST, plays DESC
    ${limit}`;
  const countSql = `WITH f AS (SELECT * FROM scrobbles ${w.sql}) SELECT count(DISTINCT ${g.key})::INTEGER AS c FROM f`;
  return { sql, countSql, params: w.params };
}
