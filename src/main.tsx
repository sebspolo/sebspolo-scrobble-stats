import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import './style.css';
import { loadScrobbles, query, type Result } from './db';
import { getMeta, listUsers, loadRows, type UserMeta } from './store';
import { syncUser, type SyncProgress } from './sync';
import { Explorer } from './ui/Explorer';
import { SqlConsole } from './ui/SqlConsole';
import { Overview } from './ui/Overview';
import { readHash, writeHash } from './hash';

type Tab = 'explore' | 'sql';

function App() {
  const initial = readHash();
  const [input, setInput] = useState(initial.u || localStorage.getItem('lastUser') || '');
  const [user, setUser] = useState<string>(initial.u || localStorage.getItem('lastUser') || '');
  const [meta, setMeta] = useState<UserMeta | undefined>();
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [loading, setLoading] = useState<string | null>(null);
  const [dataVersion, setDataVersion] = useState(0); // bumps when the DuckDB table is rebuilt
  const [tab, setTab] = useState<Tab>((initial.tab as Tab) || 'explore');
  const [error, setError] = useState<string | null>(null);
  const [known, setKnown] = useState<UserMeta[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    listUsers().then(setKnown);
  }, [meta]);

  async function rebuild(key: string) {
    setLoading('Loading scrobbles…');
    const t0 = performance.now();
    const rows = await loadRows(key);
    setLoading(`Building tables for ${rows.length.toLocaleString()} scrobbles…`);
    await loadScrobbles(rows);
    console.info(`loaded ${rows.length} rows in ${Math.round(performance.now() - t0)} ms`);
    setLoading(null);
    setDataVersion((v) => v + 1);
  }

  async function runSync(name: string, full = false) {
    if (syncing) return;
    setSyncing(true);
    setError(null);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const m = await syncUser(name, { full, signal: ac.signal, onProgress: setProgress });
      setMeta(m);
      if (m.user !== user) setUser(m.user);
      localStorage.setItem('lastUser', m.user);
      setSyncing(false);
      return m;
    } catch (e: any) {
      setSyncing(false);
      const m = await getMeta(name.toLowerCase());
      setMeta(m);
      if (e?.name !== 'AbortError') setError(String(e?.message || e));
      return m;
    }
  }

  // Open a user: show stored data right away, then fetch anything new.
  async function openUser(name: string, full = false) {
    const key = name.trim().toLowerCase();
    if (!key) return;
    setUser(key);
    setProgress(null);
    localStorage.setItem('lastUser', key);
    writeHash({ u: key });
    const existing = await getMeta(key);
    setMeta(existing);
    let shown = false;
    if (existing && existing.count > 0 && !full) {
      await rebuild(key);
      shown = true;
    } else {
      setDataVersion(0);
    }
    const before = existing?.count ?? 0;
    const m = await runSync(key, full);
    if (m && m.count > 0 && (!shown || m.count !== before || full)) await rebuild(m.user);
  }

  useEffect(() => {
    if (user) openUser(user);
  }, []);

  const job = meta?.job;
  return (
    <div class="app">
      <header>
        <h1>scrobble stats</h1>
        <form
          class="userform"
          onSubmit={(e) => {
            e.preventDefault();
            openUser(input);
          }}
        >
          <input
            placeholder="Last.fm username"
            value={input}
            list="known-users"
            onInput={(e) => setInput((e.target as HTMLInputElement).value)}
          />
          <datalist id="known-users">
            {known.map((k) => (
              <option value={k.displayName} />
            ))}
          </datalist>
          <button type="submit" disabled={syncing}>
            Load
          </button>
          {syncing ? (
            <button type="button" onClick={() => abortRef.current?.abort()}>
              Pause sync
            </button>
          ) : (
            meta && (
              <>
                <button type="button" onClick={() => openUser(meta.user)} title="Fetch new scrobbles">
                  {job ? 'Resume sync' : 'Update'}
                </button>
                <button
                  type="button"
                  class="subtle"
                  title="Delete stored scrobbles for this user and download everything again"
                  onClick={() => {
                    if (confirm(`Re-download all scrobbles for ${meta.displayName}?`)) openUser(meta.user, true);
                  }}
                >
                  Full resync
                </button>
              </>
            )
          )}
        </form>
      </header>

      <SyncStatus progress={progress} meta={meta} syncing={syncing} />
      {error && <div class="error">{error}</div>}
      {loading && <div class="loading">{loading}</div>}
      {syncing && dataVersion > 0 && !loading && (
        <div class="muted">Showing what was stored before this sync. Tables refresh when it finishes.</div>
      )}

      {dataVersion > 0 && (
        <>
          <Overview version={dataVersion} />
          <nav class="tabs">
            <button class={tab === 'explore' ? 'on' : ''} onClick={() => setTab('explore')}>
              Explorer
            </button>
            <button class={tab === 'sql' ? 'on' : ''} onClick={() => setTab('sql')}>
              SQL
            </button>
          </nav>
          {tab === 'explore' ? <Explorer version={dataVersion} user={user} /> : <SqlConsole version={dataVersion} />}
        </>
      )}
      {!user && (
        <p class="hint">
          Enter a Last.fm username to download its full scrobble history into this browser. Nothing leaves your
          machine except requests to Last.fm.
        </p>
      )}
      <footer>
        Data from <a href="https://www.last.fm/api">Last.fm</a>. Stored locally in your browser (IndexedDB). Times are
        shown in your local time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}).
      </footer>
    </div>
  );
}

function fmtDuration(ms: number) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

function SyncStatus({ progress: p, meta, syncing }: { progress: SyncProgress | null; meta?: UserMeta; syncing: boolean }) {
  if (p && (syncing || p.phase === 'error' || p.phase === 'aborted')) {
    const pct = p.totalPages ? (p.pagesDone / p.totalPages) * 100 : 0;
    const elapsed = Date.now() - p.startedAt;
    const doneNow = p.pagesDone - p.pagesAtStart;
    const eta = doneNow > 2 && p.totalPages ? (elapsed / doneNow) * (p.totalPages - p.pagesDone) : null;
    return (
      <div class="sync">
        <div class="bar">
          <div style={{ width: `${pct}%` }} />
        </div>
        <div class="syncline">
          {p.phase === 'starting' && 'Checking user…'}
          {p.phase === 'fetching' && (
            <>
              Page {p.pagesDone.toLocaleString()} / {p.totalPages.toLocaleString()} · ~{p.rowsDone.toLocaleString()} of{' '}
              {p.expectedTotal.toLocaleString()} scrobbles
              {eta != null && ` · about ${fmtDuration(eta)} left`}
              {p.retries > 0 && ` · ${p.retries} retries`}
            </>
          )}
          {(p.phase === 'error' || p.phase === 'aborted') && p.message}
          {p.message && p.phase === 'fetching' && <span class="muted"> · {p.message}</span>}
        </div>
        {p.nowPlaying && (
          <div class="muted">
            Now playing: {p.nowPlaying.artist} — {p.nowPlaying.track}
          </div>
        )}
      </div>
    );
  }
  if (meta) {
    return (
      <div class="sync muted">
        {meta.displayName}: {meta.count.toLocaleString()} scrobbles stored
        {meta.lastSyncAt ? ` · last synced ${new Date(meta.lastSyncAt).toLocaleString()}` : ''}
        {meta.job && ` · sync incomplete (${meta.job.done.length}/${meta.job.totalPages} pages)`}
        {p?.nowPlaying && ` · now playing: ${p.nowPlaying.artist} — ${p.nowPlaying.track}`}
      </div>
    );
  }
  return null;
}

// expose for debugging in the console
(window as any).__loadScrobbles = loadScrobbles;
(window as any).sql = async (s: string) => {
  const r: Result = await query(s);
  console.table(r.rows.map((row) => Object.fromEntries(r.columns.map((c, i) => [c, row[i]]))));
  return r;
};

render(<App />, document.getElementById('app')!);
