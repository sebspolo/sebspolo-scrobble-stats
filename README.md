# scrobble stats

A browser-only Last.fm stats explorer. Enter a username; the app downloads the full scrobble history from the Last.fm API into your browser (IndexedDB) and queries it with DuckDB-WASM. No server, no uploads.

## How it works

1. **Sync** (`src/sync.ts`): `user.getRecentTracks`, 200 per page, 3 requests in flight, at most 4 starts per second. Each sync is a job with a fixed `to` timestamp so pages never shift while it runs. Every page is saved as it arrives, so a closed tab or error resumes where it stopped. Later syncs only fetch scrobbles newer than the last job (`from = last to + 1`). The "now playing" entry (no timestamp) is skipped. Retryable errors (8, 11, 16, 29, 5xx, network) back off exponentially.
2. **Storage** (`src/store.ts`): IndexedDB, one record per fetched page, keyed by username.
3. **Query layer** (`src/db.ts`): on load, rows go into DuckDB through Arrow and a `scrobbles` table is built with derived fields (local time, weekday, week, month, year, hour, part of day, session id with a 30 minute gap, position in session, back-to-back run ids for tracks and artists).
4. **Explorer** (`src/explore.ts`, `src/ui/Explorer.tsx`): stackable AND filters, group by track/album/artist/time unit/session, and a "best stretch" peak per group over N calendar days or N rolling hours. Click a row to see its scrobbles. State lives in the URL hash.
5. **SQL tab**: run any SQL against the `scrobbles` table.

## Develop

```sh
npm install
npm run dev
```

Offline testing against a mock API (80k fake scrobbles, random errors):

```sh
npm run mock                      # http://localhost:8787/2.0/
# open the app with ?api=http://localhost:8787/2.0/ and load user "mockuser"
```

`scripts/e2e.mjs` drives that flow with Playwright (sync, reload mid-sync to test resume, explorer queries).

Deploys to GitHub Pages from `main` via `.github/workflows/deploy.yml`.
