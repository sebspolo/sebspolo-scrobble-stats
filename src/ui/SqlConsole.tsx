import { useEffect, useState } from 'preact/hooks';
import { query, type Result } from '../db';
import { ResultTable } from './ResultTable';

const EXAMPLES: [string, string][] = [
  [
    'Top artists on Saturdays',
    `SELECT mode(artist) AS artist, count(*) AS plays
FROM scrobbles
WHERE weekday = 6
GROUP BY artist_key
ORDER BY plays DESC
LIMIT 50`,
  ],
  [
    'Busiest single days',
    `SELECT day, weekday_name, count(*) AS plays
FROM scrobbles
GROUP BY ALL
ORDER BY plays DESC
LIMIT 50`,
  ],
  [
    'Longest listening sessions',
    `SELECT session_id, min(played_at) AS started, count(*) AS plays,
       ((max(uts) - min(uts)) / 60) AS minutes
FROM scrobbles
GROUP BY session_id
ORDER BY plays DESC
LIMIT 50`,
  ],
  [
    'Best 100-day stretch per artist',
    `WITH daily AS (
  SELECT artist_key, day_num, count(*) AS c FROM scrobbles GROUP BY ALL
), rolled AS (
  SELECT artist_key, day_num,
    sum(c) OVER (PARTITION BY artist_key ORDER BY day_num
                 RANGE BETWEEN 99 PRECEDING AND CURRENT ROW) AS plays
  FROM daily
)
SELECT artist_key, max(plays) AS best_100_days
FROM rolled GROUP BY artist_key
ORDER BY best_100_days DESC
LIMIT 50`,
  ],
  [
    'Most plays of one track in a row',
    `SELECT mode(track) AS track, mode(artist) AS artist, count(*) AS in_a_row,
       min(played_at) AS started
FROM scrobbles
GROUP BY track_run_id
ORDER BY in_a_row DESC
LIMIT 50`,
  ],
];

export function SqlConsole({ version }: { version: number }) {
  const [sql, setSql] = useState(() => localStorage.getItem('sql') || EXAMPLES[0][1]);
  const [result, setResult] = useState<Result | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [schema, setSchema] = useState<Result | null>(null);
  const [ms, setMs] = useState(0);

  useEffect(() => {
    query('DESCRIBE scrobbles').then(setSchema);
  }, [version]);

  const run = async (text = sql) => {
    localStorage.setItem('sql', text);
    const t0 = performance.now();
    try {
      const r = await query(text);
      setMs(Math.round(performance.now() - t0));
      if (r.rows.length > 2000) r.rows = r.rows.slice(0, 2000);
      setResult(r);
      setErr(null);
    } catch (e: any) {
      setErr(String(e?.message || e));
    }
  };

  return (
    <section class="sqlconsole">
      <div class="row">
        Examples:
        {EXAMPLES.map(([label, q]) => (
          <button
            class="chip"
            onClick={() => {
              setSql(q);
              run(q);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <textarea
        value={sql}
        rows={10}
        spellcheck={false}
        onInput={(e) => setSql((e.target as HTMLTextAreaElement).value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            run();
          }
        }}
      />
      <div class="row">
        <button onClick={() => run()}>Run (Ctrl/⌘+Enter)</button>
        {result && !err && (
          <span class="muted">
            {result.rows.length.toLocaleString()} rows · {ms} ms
          </span>
        )}
      </div>
      {err && <pre class="error">{err}</pre>}
      {result && !err && <ResultTable result={result} />}
      {schema && (
        <details>
          <summary>Columns in the scrobbles table</summary>
          <ul class="schema">
            {schema.rows.map((r) => (
              <li>
                <code>{r[0]}</code> <span class="muted">{String(r[1]).toLowerCase()}</span>
              </li>
            ))}
          </ul>
          <p class="muted">
            Times are local wall-clock time. <code>weekday</code>: 1 = Monday … 7 = Sunday. <code>day_num</code>: days
            since 1970-01-01, handy for rolling windows. A new <code>session_id</code> starts after a gap of more than
            30 minutes. <code>track_run_id</code>/<code>artist_run_id</code> change whenever the track/artist changes,
            so grouping by them gives back-to-back runs.
          </p>
        </details>
      )}
    </section>
  );
}
