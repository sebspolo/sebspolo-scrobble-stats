// DuckDB-WASM setup and the derived `scrobbles` table.
import * as duckdb from '@duckdb/duckdb-wasm';
import mvpWasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import mvpWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import ehWasm from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import ehWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import { Table, Utf8, vectorFromArray } from 'apache-arrow';
import type { Row } from './lastfm';

let dbp: Promise<{ db: duckdb.AsyncDuckDB; conn: duckdb.AsyncDuckDBConnection }> | null = null;

export function getDB() {
  if (!dbp) {
    dbp = (async () => {
      const bundle = await duckdb.selectBundle({
        mvp: { mainModule: mvpWasm, mainWorker: mvpWorker },
        eh: { mainModule: ehWasm, mainWorker: ehWorker },
      });
      const worker = new Worker(bundle.mainWorker!);
      const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
      await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
      const conn = await db.connect();
      return { db, conn };
    })();
  }
  return dbp;
}

export type Value = string | number | boolean | null;
export interface Result {
  columns: string[];
  types: string[];
  rows: Value[][];
}

function convert(v: any, type: string): Value {
  if (v == null) return null;
  if (typeof v === 'bigint') return Number(v);
  if (type.startsWith('Timestamp')) return new Date(Number(v)).toISOString().replace('T', ' ').slice(0, 19);
  if (type.startsWith('Date')) return new Date(Number(v)).toISOString().slice(0, 10);
  if (typeof v === 'object') return JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? Number(x) : x));
  return v;
}

function toResult(table: any): Result {
  const fields = table.schema.fields;
  const columns: string[] = fields.map((f: any) => f.name);
  const types: string[] = fields.map((f: any) => String(f.type));
  const cols = fields.map((_f: any, i: number) => table.getChildAt(i));
  const rows: Value[][] = [];
  for (let r = 0; r < table.numRows; r++) {
    const row: Value[] = new Array(cols.length);
    for (let c = 0; c < cols.length; c++) row[c] = convert(cols[c]?.get(r), types[c]);
    rows.push(row);
  }
  return { columns, types, rows };
}

export async function query(sql: string, params: Value[] = []): Promise<Result> {
  const { conn } = await getDB();
  if (params.length === 0) return toResult(await conn.query(sql));
  const stmt = await conn.prepare(sql);
  try {
    return toResult(await stmt.query(...params));
  } finally {
    await stmt.close();
  }
}

/** Seconds to add to a UTC unix time to get local wall-clock time (handles DST per timestamp). */
function localOffset(uts: number) {
  return -new Date(uts * 1000).getTimezoneOffset() * 60;
}

export const SESSION_GAP_SECONDS = 30 * 60;

/**
 * Load rows into DuckDB and build the `scrobbles` table with derived fields.
 * All derived time fields use the browser's local time zone.
 */
export async function loadScrobbles(rows: Row[]) {
  const { conn } = await getDB();
  const n = rows.length;
  const cols = { u: new Array(n), l: new Array(n), ar: new Array(n), al: new Array(n), tr: new Array(n), am: new Array(n), lm: new Array(n), tm: new Array(n) };
  for (let i = 0; i < n; i++) {
    const r = rows[i];
    cols.u[i] = r[0];
    cols.l[i] = r[0] + localOffset(r[0]);
    cols.ar[i] = r[1];
    cols.al[i] = r[2];
    cols.tr[i] = r[3];
    cols.am[i] = r[4];
    cols.lm[i] = r[5];
    cols.tm[i] = r[6];
  }
  const table = new Table({
    uts: vectorFromArray(Float64Array.from(cols.u)),
    lts: vectorFromArray(Float64Array.from(cols.l)),
    artist: vectorFromArray(cols.ar, new Utf8()),
    album: vectorFromArray(cols.al, new Utf8()),
    track: vectorFromArray(cols.tr, new Utf8()),
    artist_mbid: vectorFromArray(cols.am, new Utf8()),
    album_mbid: vectorFromArray(cols.lm, new Utf8()),
    track_mbid: vectorFromArray(cols.tm, new Utf8()),
  });
  await conn.query('DROP TABLE IF EXISTS raw_in');
  await conn.insertArrowTable(table, { name: 'raw_in' });
  await conn.query(`CREATE OR REPLACE TEMP TABLE raw AS
    SELECT uts::BIGINT AS uts, lts::BIGINT AS lts, artist, album, track, artist_mbid, album_mbid, track_mbid FROM raw_in`);
  await conn.query('DROP TABLE raw_in');

  await conn.query(`
    CREATE OR REPLACE TABLE scrobbles AS
    WITH ordered AS (
      SELECT *, row_number() OVER (ORDER BY uts, artist, track) AS n,
             make_timestamp(lts * 1000000) AS played_at,
             lower(artist) AS artist_key,
             lower(artist) || ' :: ' || lower(album) AS album_key,
             lower(artist) || ' :: ' || lower(track) AS track_key
      FROM raw
    ),
    gaps AS (
      SELECT *, uts - lag(uts) OVER (ORDER BY n) AS gap_before,
             CASE WHEN track_key IS DISTINCT FROM lag(track_key) OVER (ORDER BY n) THEN 1 ELSE 0 END AS new_track_run,
             CASE WHEN artist_key IS DISTINCT FROM lag(artist_key) OVER (ORDER BY n) THEN 1 ELSE 0 END AS new_artist_run
      FROM ordered
    ),
    sess AS (
      SELECT *,
        sum(CASE WHEN gap_before IS NULL OR gap_before > ${SESSION_GAP_SECONDS} THEN 1 ELSE 0 END) OVER (ORDER BY n) AS session_id,
        sum(new_track_run) OVER (ORDER BY n) AS track_run_id,
        sum(new_artist_run) OVER (ORDER BY n) AS artist_run_id
      FROM gaps
    )
    SELECT
      n::INTEGER AS n, uts, played_at,
      artist, album, track, artist_mbid, album_mbid, track_mbid,
      artist_key, album_key, track_key,
      played_at::DATE AS day,
      (lts // 86400)::INTEGER AS day_num,
      year(played_at)::INTEGER AS year,
      quarter(played_at)::INTEGER AS quarter,
      month(played_at)::INTEGER AS month,
      monthname(played_at) AS month_name,
      day(played_at)::INTEGER AS day_of_month,
      dayofyear(played_at)::INTEGER AS day_of_year,
      isodow(played_at)::INTEGER AS weekday,
      dayname(played_at) AS weekday_name,
      isoyear(played_at)::INTEGER AS iso_year,
      week(played_at)::INTEGER AS iso_week,
      date_trunc('week', played_at)::DATE AS week_start,
      date_trunc('month', played_at)::DATE AS month_start,
      hour(played_at)::INTEGER AS hour,
      CASE WHEN hour(played_at) < 6 THEN 'night' WHEN hour(played_at) < 12 THEN 'morning'
           WHEN hour(played_at) < 18 THEN 'afternoon' ELSE 'evening' END AS daypart,
      (hour(played_at) >= 20 OR hour(played_at) < 6) AS is_night,
      gap_before::INTEGER AS gap_before,
      session_id::INTEGER AS session_id,
      (row_number() OVER (PARTITION BY session_id ORDER BY n))::INTEGER AS session_pos,
      track_run_id::INTEGER AS track_run_id,
      artist_run_id::INTEGER AS artist_run_id
    FROM sess
    ORDER BY n`);
  await conn.query('DROP TABLE raw');
}
