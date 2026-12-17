// Quick test: load N synthetic rows straight into DuckDB and run explorer-like queries.
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage();
page.on('console', (m) => m.type() !== 'debug' && console.log('[console]', m.type(), m.text().slice(0, 400)));
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://localhost:4173/');
const out = await page.evaluate(async (n) => {
  const rows = [];
  let t = 1580000000;
  for (let i = 0; i < n; i++) { t += 100 + (i % 37) * 400; rows.push([t, 'Artist ' + (i % 500), 'Album ' + (i % 900), 'Track ' + (i % 7000), '', '', '']); }
  const t0 = performance.now();
  await window.__loadScrobbles(rows);
  const t1 = performance.now();
  const r = await window.sql('SELECT count(*), min(played_at), max(session_id), max(track_run_id) FROM scrobbles');
  return { ms: Math.round(t1 - t0), r: r.rows };
}, Number(process.argv[2] || 80000));
console.log(JSON.stringify(out));
await browser.close();
