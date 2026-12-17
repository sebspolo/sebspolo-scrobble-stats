// Mock of the Last.fm endpoints this app uses, for offline testing.
// Usage: node mock/server.mjs [port] [scrobbles]   then open the app with ?api=http://localhost:8787/2.0/
// Users: "mockuser" (N scrobbles), "tiny" (1 scrobble), any other name -> error 6.
import http from 'node:http';

const port = Number(process.argv[2] || 8787);
const N = Number(process.argv[3] || 80000);
const ERROR_RATE = Number(process.env.ERROR_RATE ?? 0.05);
const LATENCY = Number(process.env.LATENCY ?? 50);

// deterministic PRNG
let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

const artists = Array.from({ length: 1500 }, (_, i) => ({
  name: i % 97 === 0 ? `Olivia ${['Rodrigo', 'Dean', 'Newton', 'Tremor'][i % 4]} ${i}` : `Artist ${i}`,
  albums: Array.from({ length: 1 + (i % 4) }, (_, a) => ({
    name: a === 0 && i % 5 === 0 ? '' : `Album ${i}-${a}`,
    tracks: Array.from({ length: 6 + ((i + a) % 8) }, (_, t) => `${['Night', 'Song', 'Never', 'Nova', 'Echo', 'Saturday'][t % 6]} ${i}.${a}.${t}`),
  })),
}));
// Zipf-ish artist popularity
const pick = () => artists[Math.floor(artists.length * rnd() ** 3)];

function generate(n) {
  const out = [];
  let t = Math.floor(Date.now() / 1000) - 60 * 60 * 3; // newest ~3h ago
  while (out.length < n) {
    // a session of 1–40 plays
    const len = 1 + Math.floor(rnd() * 40);
    const a = pick();
    for (let k = 0; k < len && out.length < n; k++) {
      const ar = rnd() < 0.6 ? a : pick();
      const al = ar.albums[Math.floor(rnd() * ar.albums.length)];
      const tr = al.tracks[Math.floor(rnd() * al.tracks.length)];
      const repeats = rnd() < 0.03 ? 2 + Math.floor(rnd() * 6) : 1;
      for (let r = 0; r < repeats && out.length < n; r++) {
        out.push({ uts: t, artist: ar.name, album: al.name, track: tr });
        t -= 150 + Math.floor(rnd() * 150);
      }
    }
    t -= 60 * 40 + Math.floor(rnd() * 60 * 60 * 30); // gap between sessions
  }
  // a couple of same-second duplicates like real data sometimes has
  out.splice(10, 0, { ...out[10] });
  return out; // newest first
}

const data = generate(N);
console.log(`mock: ${data.length} scrobbles from ${new Date(data.at(-1).uts * 1000).toISOString()} to ${new Date(data[0].uts * 1000).toISOString()}`);

const fmtTrack = (s) => ({
  artist: { mbid: '', '#text': s.artist },
  streamable: '0',
  image: [{ size: 'small', '#text': '' }],
  mbid: '',
  album: { mbid: '', '#text': s.album },
  name: s.track,
  url: 'https://www.last.fm/music/x',
  date: { uts: String(s.uts), '#text': new Date(s.uts * 1000).toUTCString() },
});

let requests = 0;
http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const q = url.searchParams;
    requests++;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json');
    const send = (code, body) => setTimeout(() => { res.statusCode = code; res.end(JSON.stringify(body)); }, LATENCY);
    if (q.get('api_key') !== '371c814c83fb42307fc85fe9561c70ff') return send(403, { error: 10, message: 'Invalid API key' });
    const method = (q.get('method') || '').toLowerCase();
    const user = (q.get('user') || '').toLowerCase();
    const rows = user === 'mockuser' ? data : user === 'tiny' ? data.slice(0, 1) : null;
    if (!rows) return send(404, { error: 6, message: 'User not found' });
    if (method !== 'user.getinfo' && rnd() < ERROR_RATE) {
      return rnd() < 0.5
        ? send(500, { error: 8, message: 'Operation failed - Most likely the backend service failed. Please try again.' })
        : send(429, { error: 29, message: 'Rate Limit Exceeded' });
    }
    if (method === 'user.getinfo') {
      return send(200, { user: { name: user === 'mockuser' ? 'MockUser' : 'tiny', playcount: String(rows.length), registered: { unixtime: String(rows.at(-1).uts), '#text': rows.at(-1).uts }, url: 'https://www.last.fm/user/x', image: [] } });
    }
    if (method === 'user.getrecenttracks') {
      const limit = Math.min(200, Number(q.get('limit') || 50));
      const page = Number(q.get('page') || 1);
      const from = Number(q.get('from') || 0);
      const to = Number(q.get('to') || 9e12);
      const inRange = rows.filter((r) => r.uts >= from && r.uts <= to);
      const totalPages = Math.ceil(inRange.length / limit);
      let tracks = inRange.slice((page - 1) * limit, page * limit).map(fmtTrack);
      if (page === 1) tracks = [{ ...fmtTrack(rows[0]), date: undefined, '@attr': { nowplaying: 'true' } }, ...tracks];
      const track = tracks.length === 1 ? tracks[0] : tracks;
      return send(200, { recenttracks: { track, '@attr': { user, totalPages: String(totalPages), page: String(page), perPage: String(limit), total: String(inRange.length) } } });
    }
    send(400, { error: 3, message: 'Invalid method' });
  })
  .listen(port, () => console.log(`mock Last.fm on http://localhost:${port}/2.0/`));

setInterval(() => requests && console.log(`requests: ${requests}`), 10000).unref();
