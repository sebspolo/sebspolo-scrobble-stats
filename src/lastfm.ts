// Minimal Last.fm API client: read-only methods, retries, and a shared rate limiter.

export const API_KEY = '371c814c83fb42307fc85fe9561c70ff';

// For local testing against the mock server: ?api=http://localhost:8787/2.0/
const params = new URLSearchParams(location.search);
export const API_BASE = params.get('api') || 'https://ws.audioscrobbler.com/2.0/';

export const PAGE_SIZE = 200; // max allowed by user.getRecentTracks

/** One stored scrobble. Kept as a tuple to keep IndexedDB small. */
export type Row = [
  uts: number,
  artist: string,
  album: string,
  track: string,
  artistMbid: string,
  albumMbid: string,
  trackMbid: string,
];

export class LastfmError extends Error {
  constructor(public code: number, message: string, public retryable: boolean) {
    super(message);
  }
}

// Error codes that are worth retrying (Last.fm returns these intermittently, esp. on deep pages).
const RETRYABLE = new Set([8, 11, 16, 29]);

// --- simple rate limiter: at most `rate` request starts per second across the app ---
let nextSlot = 0;
async function rateLimit(rate = 4) {
  const now = performance.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + 1000 / rate;
  if (slot > now) await sleep(slot - now);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call(method: string, args: Record<string, string | number>, signal?: AbortSignal): Promise<any> {
  const url = new URL(API_BASE);
  url.searchParams.set('method', method);
  url.searchParams.set('api_key', API_KEY);
  url.searchParams.set('format', 'json');
  for (const [k, v] of Object.entries(args)) url.searchParams.set(k, String(v));

  await rateLimit();
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new LastfmError(-1, 'Network error', true);
  }
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON (e.g. 502 HTML page) */
  }
  if (body && typeof body.error === 'number') {
    throw new LastfmError(body.error, body.message || `Last.fm error ${body.error}`, RETRYABLE.has(body.error));
  }
  if (!res.ok || !body) {
    throw new LastfmError(res.status, `HTTP ${res.status}`, res.status >= 500 || res.status === 429);
  }
  return body;
}

/** Call with exponential backoff on retryable errors. */
export async function callWithRetry(
  method: string,
  args: Record<string, string | number>,
  opts: { signal?: AbortSignal; attempts?: number; onRetry?: (e: LastfmError, attempt: number) => void } = {},
) {
  const attempts = opts.attempts ?? 8;
  for (let i = 1; ; i++) {
    try {
      return await call(method, args, opts.signal);
    } catch (e) {
      if (!(e instanceof LastfmError) || !e.retryable || i >= attempts) throw e;
      opts.onRetry?.(e, i);
      // rate limit: back off harder
      const base = e.code === 29 ? 5000 : 800;
      await sleep(Math.min(30000, base * 2 ** (i - 1)) * (0.75 + Math.random() * 0.5));
      if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    }
  }
}

export interface UserInfo {
  name: string;
  playcount: number;
  registered: number; // unix seconds
  url: string;
  image?: string;
}

export async function getUserInfo(user: string, signal?: AbortSignal): Promise<UserInfo> {
  const body = await callWithRetry('user.getinfo', { user }, { signal, attempts: 4 });
  const u = body.user;
  const img = (u.image || []).find((i: any) => i.size === 'large')?.['#text'];
  return {
    name: u.name,
    playcount: Number(u.playcount) || 0,
    registered: Number(u.registered?.unixtime ?? u.registered?.['#text']) || 0,
    url: u.url,
    image: img || undefined,
  };
}

export interface RecentPage {
  rows: Row[];
  totalPages: number;
  total: number;
  nowPlaying?: { artist: string; track: string; album: string };
}

const text = (v: any): string => (v == null ? '' : typeof v === 'string' ? v : v['#text'] ?? v.name ?? '');

export async function getRecentTracksPage(
  user: string,
  page: number,
  from: number,
  to: number,
  opts: { signal?: AbortSignal; onRetry?: (e: LastfmError, attempt: number) => void } = {},
): Promise<RecentPage> {
  const args: Record<string, string | number> = { user, page, limit: PAGE_SIZE, to };
  if (from > 0) args.from = from;
  const body = await callWithRetry('user.getrecenttracks', args, opts);
  const rt = body.recenttracks;
  const attr = rt['@attr'] || {};
  // A single result comes back as an object instead of an array.
  const list: any[] = Array.isArray(rt.track) ? rt.track : rt.track ? [rt.track] : [];
  const rows: Row[] = [];
  let nowPlaying: RecentPage['nowPlaying'];
  for (const t of list) {
    if (t['@attr']?.nowplaying === 'true' || !t.date) {
      nowPlaying = { artist: text(t.artist), track: text(t.name), album: text(t.album) };
      continue;
    }
    rows.push([
      Number(t.date.uts),
      text(t.artist),
      text(t.album),
      text(t.name),
      t.artist?.mbid || '',
      t.album?.mbid || '',
      t.mbid || '',
    ]);
  }
  return {
    rows,
    totalPages: Number(attr.totalPages) || 0,
    total: Number(attr.total) || 0,
    nowPlaying,
  };
}
