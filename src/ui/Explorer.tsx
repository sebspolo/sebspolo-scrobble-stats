import { useEffect, useRef, useState } from 'preact/hooks';
import { query, type Result, type Value } from '../db';
import {
  buildQuery,
  DEFAULT_STATE,
  defaultSortFor,
  FIELDS,
  fieldById,
  GROUPS,
  groupSpec,
  OPS,
  PAGE_ROWS,
  type ExploreState,
  type Filter,
  type GroupBy,
} from '../explore';
import { readHash, writeHash } from '../hash';
import { ResultTable } from './ResultTable';

function loadState(): ExploreState {
  try {
    const q = readHash().q;
    if (q) return { ...DEFAULT_STATE, ...JSON.parse(q) };
  } catch {
    /* ignore */
  }
  return DEFAULT_STATE;
}

export function Explorer({ version }: { version: number; user: string }) {
  const [state, setState] = useState<ExploreState>(loadState);
  const [result, setResult] = useState<Result | null>(null);
  const [total, setTotal] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [ms, setMs] = useState(0);
  const [showSql, setShowSql] = useState(false);
  const seq = useRef(0);

  const update = (patch: Partial<ExploreState>) => setState((s) => ({ ...s, page: 0, ...patch }));

  useEffect(() => {
    writeHash({ q: JSON.stringify(state) });
    const id = ++seq.current;
    const t = setTimeout(async () => {
      const { sql, countSql, params } = buildQuery(state);
      const t0 = performance.now();
      try {
        const [r, c] = await Promise.all([query(sql, params), query(countSql, params)]);
        if (id !== seq.current) return;
        setResult(r);
        setTotal(Number(c.rows[0][0]));
        setErr(null);
        setMs(Math.round(performance.now() - t0));
      } catch (e: any) {
        if (id === seq.current) setErr(String(e?.message || e));
      }
    }, 250);
    return () => clearTimeout(t);
  }, [state, version]);

  const setFilter = (i: number, f: Filter | null) => {
    const filters = [...state.filters];
    if (f) filters[i] = f;
    else filters.splice(i, 1);
    update({ filters });
  };

  const setGroup = (group: GroupBy) => {
    let window = state.window;
    if (group === 'none') window = null;
    update({ group, window, ...defaultSortFor(group, window) });
  };

  const setWindow = (window: ExploreState['window']) => {
    const group = window && state.group === 'none' ? 'all' : state.group;
    update({ window, group, ...defaultSortFor(group, window) });
  };

  const drill = (row: Record<string, Value>) => {
    const spec = groupSpec(state.group);
    if (!spec?.drill) return;
    const extra = spec.drill(row);
    // replace existing filters on the same fields
    const fields = new Set(extra.map((f) => f.field));
    update({ filters: [...state.filters.filter((f) => !fields.has(f.field)), ...extra], group: 'none', window: null, sort: 'played_at', desc: true });
  };

  const pages = Math.max(1, Math.ceil(total / PAGE_ROWS));
  const unitLabel = state.group === 'none' ? 'scrobbles' : 'groups';
  const spec = groupSpec(state.group);

  return (
    <section class="explorer">
      <div class="panel">
        <div class="filters">
          {state.filters.map((f, i) => (
            <FilterRow filter={f} onChange={(nf) => setFilter(i, nf)} />
          ))}
          <div class="row">
            <button
              onClick={() => update({ filters: [...state.filters, { field: 'artist', op: 'contains', value: '' }] })}
            >
              + Filter
            </button>
            {state.filters.length > 0 && (
              <button class="subtle" onClick={() => update({ filters: [] })}>
                Clear filters
              </button>
            )}
          </div>
        </div>
        <div class="row controls">
          <label>
            Group by{' '}
            <select value={state.group} onChange={(e) => setGroup((e.target as HTMLSelectElement).value as GroupBy)}>
              {GROUPS.map((g) => (
                <option value={g.id}>{g.label}</option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={!!state.window}
              onChange={(e) => setWindow((e.target as HTMLInputElement).checked ? { size: 100, unit: 'days' } : null)}
            />{' '}
            Best stretch
          </label>
          {state.window && (
            <>
              <input
                type="number"
                min={1}
                class="small"
                value={state.window.size}
                onInput={(e) => {
                  const size = Number((e.target as HTMLInputElement).value);
                  if (size > 0) setWindow({ ...state.window!, size });
                }}
              />
              <select
                value={state.window.unit}
                onChange={(e) => setWindow({ ...state.window!, unit: (e.target as HTMLSelectElement).value as 'days' | 'hours' })}
              >
                <option value="days">calendar days</option>
                <option value="hours">hours (rolling)</option>
              </select>
            </>
          )}
        </div>
      </div>

      {err && <div class="error">{err}</div>}
      {result && (
        <>
          <div class="row meta">
            <span>
              {total.toLocaleString()} {unitLabel} · {ms} ms
              {spec?.drill && ' · click a row to see its scrobbles'}
            </span>
            <span class="pager">
              <button disabled={state.page === 0} onClick={() => setState({ ...state, page: state.page - 1 })}>
                ‹
              </button>
              page {state.page + 1} / {pages.toLocaleString()}
              <button disabled={state.page + 1 >= pages} onClick={() => setState({ ...state, page: state.page + 1 })}>
                ›
              </button>
            </span>
          </div>
          <ResultTable
            result={result}
            sort={state.sort}
            desc={state.desc}
            offset={state.page * PAGE_ROWS}
            onSort={(c) => setState({ ...state, page: 0, sort: c, desc: state.sort === c ? !state.desc : true })}
            onRowClick={spec?.drill ? drill : undefined}
          />
          <button class="subtle" onClick={() => setShowSql(!showSql)}>
            {showSql ? 'Hide SQL' : 'Show SQL'}
          </button>
          {showSql && <pre class="sql">{renderSql(state)}</pre>}
        </>
      )}
    </section>
  );
}

function renderSql(state: ExploreState) {
  const { sql, params } = buildQuery(state);
  let i = 0;
  return sql
    .replace(/\?/g, () => {
      const v = params[i++];
      return typeof v === 'string' ? `'${v.replace(/'/g, "''")}'` : String(v);
    })
    .replace(/\n\s*\n/g, '\n')
    .trim();
}

function FilterRow({ filter, onChange }: { filter: Filter; onChange: (f: Filter | null) => void }) {
  const def = fieldById(filter.field);
  const ops = OPS[def.type];
  // local text state so typing isn't janky; parent debounces the query
  const [text, setText] = useState(filter.value);
  useEffect(() => setText(filter.value), [filter.value]);

  const setField = (id: string) => {
    const nd = fieldById(id);
    onChange({ field: id, op: OPS[nd.type][0].id, value: nd.type === 'bool' ? '' : '' });
  };

  let valueInput = null;
  if (def.type === 'enum') {
    const sel = new Set(filter.value.split(',').filter(Boolean));
    valueInput = (
      <span class="chips">
        {def.options!.map((o) => {
          const on = sel.has(String(o.value));
          return (
            <button
              class={'chip' + (on ? ' on' : '')}
              onClick={() => {
                const next = new Set(sel);
                if (on) next.delete(String(o.value));
                else next.add(String(o.value));
                const order = def.options!.map((x) => String(x.value)).filter((x) => next.has(x));
                onChange({ ...filter, value: order.join(',') });
              }}
            >
              {def.id === 'month' || def.id === 'weekday' ? o.label.slice(0, 3) : o.label}
            </button>
          );
        })}
      </span>
    );
  } else if (def.type !== 'bool') {
    const inputType = (def.type === 'date' ? 'date' : def.type === 'int' ? 'number' : 'text') as string;
    if (filter.op === 'between') {
      const [a = '', b = ''] = filter.value.split('..');
      valueInput = (
        <>
          <input type={inputType as any} value={a} onInput={(e) => onChange({ ...filter, value: `${(e.target as HTMLInputElement).value}..${b}` })} />
          and
          <input type={inputType as any} value={b} onInput={(e) => onChange({ ...filter, value: `${a}..${(e.target as HTMLInputElement).value}` })} />
        </>
      );
    } else {
      valueInput = (
        <input
          type={inputType as any}
          value={text}
          placeholder={def.type === 'text' ? 'text…' : ''}
          onInput={(e) => {
            const v = (e.target as HTMLInputElement).value;
            setText(v);
            onChange({ ...filter, value: v });
          }}
        />
      );
    }
  }

  return (
    <div class="row filter">
      <select value={filter.field} onChange={(e) => setField((e.target as HTMLSelectElement).value)}>
        {FIELDS.map((f) => (
          <option value={f.id}>{f.label}</option>
        ))}
      </select>
      <select value={filter.op} onChange={(e) => onChange({ ...filter, op: (e.target as HTMLSelectElement).value, value: filter.op === 'between' || (e.target as HTMLSelectElement).value === 'between' ? '' : filter.value })}>
        {ops.map((o) => (
          <option value={o.id}>{o.label}</option>
        ))}
      </select>
      {valueInput}
      <button class="subtle x" title="Remove filter" onClick={() => onChange(null)}>
        ×
      </button>
    </div>
  );
}
