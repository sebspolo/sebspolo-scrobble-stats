// Sync orchestration: full first sync, resumable, then incremental syncs.
import { getRecentTracksPage, getUserInfo, LastfmError, type UserInfo } from './lastfm';
import { deleteUser, getMeta, putChunk, putMeta, type SyncJob, type UserMeta } from './store';

export interface SyncProgress {
  phase: 'starting' | 'fetching' | 'done' | 'error' | 'aborted';
  pagesDone: number;
  totalPages: number;
  rowsDone: number; // rows fetched in this job (including earlier resumed pages, approx.)
  expectedTotal: number;
  retries: number;
  message?: string;
  startedAt: number;
  nowPlaying?: { artist: string; track: string; album: string };
  info?: UserInfo;
  newRows: number; // rows added in this run
  pagesAtStart: number; // pages already done when this run started (for ETA)
}

const CONCURRENCY = 3;

export async function syncUser(
  username: string,
  opts: { full?: boolean; signal?: AbortSignal; onProgress: (p: SyncProgress) => void },
): Promise<UserMeta> {
  const p: SyncProgress = {
    phase: 'starting',
    pagesDone: 0,
    totalPages: 0,
    rowsDone: 0,
    expectedTotal: 0,
    retries: 0,
    startedAt: Date.now(),
    newRows: 0,
    pagesAtStart: 0,
  };
  const emit = () => opts.onProgress({ ...p });
  emit();

  try {
    const info = await getUserInfo(username, opts.signal);
    p.info = info;
    const key = info.name.toLowerCase();
    if (opts.full) await deleteUser(key);
    let meta: UserMeta = (await getMeta(key)) ?? {
      user: key,
      displayName: info.name,
      maxTs: 0,
      count: 0,
      lastSyncAt: 0,
      job: null,
    };
    meta.displayName = info.name;

    const onRetry = (e: LastfmError) => {
      p.retries++;
      p.message = `Retrying after: ${e.message}`;
      emit();
    };

    // Start a new job unless one is pending.
    if (!meta.job) {
      const from = meta.maxTs ? meta.maxTs + 1 : 0;
      const to = Math.floor(Date.now() / 1000);
      const first = await getRecentTracksPage(info.name, 1, from, to, { signal: opts.signal, onRetry });
      p.nowPlaying = first.nowPlaying;
      const job: SyncJob = {
        from,
        to,
        totalPages: first.totalPages,
        done: [],
        expectedTotal: first.total,
        full: from === 0,
      };
      meta.job = job;
      if (first.totalPages === 0 || first.rows.length === 0) {
        // nothing new
        meta.job = null;
        meta.maxTs = Math.max(meta.maxTs, to);
        meta.lastSyncAt = Date.now();
        await putMeta(meta);
        p.phase = 'done';
        emit();
        return meta;
      }
      job.done.push(1);
      meta.count += first.rows.length;
      p.newRows += first.rows.length;
      await putChunk(meta, `${from}-${to}-1`, first.rows);
    }

    const job = meta.job!;
    p.totalPages = job.totalPages;
    p.expectedTotal = job.expectedTotal;
    p.pagesDone = job.done.length;
    p.pagesAtStart = p.pagesDone;
    p.startedAt = Date.now();
    p.rowsDone = Math.min(job.expectedTotal, job.done.length * 200);
    p.phase = 'fetching';
    emit();

    const doneSet = new Set(job.done);
    const queue: number[] = [];
    for (let i = 1; i <= job.totalPages; i++) if (!doneSet.has(i)) queue.push(i);

    // Writes to meta must be serialized; JS is single-threaded so mutating between awaits is safe.
    const worker = async () => {
      while (queue.length) {
        if (opts.signal?.aborted) return;
        const page = queue.shift()!;
        const res = await getRecentTracksPage(info.name, page, job.from, job.to, { signal: opts.signal, onRetry });
        if (res.nowPlaying) p.nowPlaying = res.nowPlaying;
        job.done.push(page);
        meta.count += res.rows.length;
        p.newRows += res.rows.length;
        await putChunk(meta, `${job.from}-${job.to}-${page}`, res.rows);
        p.pagesDone = job.done.length;
        p.rowsDone += res.rows.length;
        p.message = undefined;
        emit();
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    meta.job = null;
    meta.maxTs = Math.max(meta.maxTs, job.to);
    meta.lastSyncAt = Date.now();
    await putMeta(meta);
    p.phase = 'done';
    emit();
    return meta;
  } catch (e: any) {
    if (e?.name === 'AbortError') {
      p.phase = 'aborted';
      p.message = 'Sync paused. Run it again to resume where it stopped.';
    } else {
      p.phase = 'error';
      p.message =
        e instanceof LastfmError && e.code === 6
          ? 'User not found.'
          : e instanceof LastfmError && e.code === 17
            ? "This user's listening history is private."
            : `${e?.message || e}. Progress is saved; run sync again to resume.`;
    }
    emit();
    throw e;
  }
}
