import { useEffect, useState } from 'preact/hooks';
import { query } from '../db';

interface Stats {
  total: number;
  first: string;
  last: string;
  artists: number;
  albums: number;
  tracks: number;
  days: number;
  span: number;
  topArtist: string;
  topArtistPlays: number;
}

export function Overview({ version }: { version: number }) {
  const [s, setS] = useState<Stats | null>(null);
  useEffect(() => {
    (async () => {
      const r = await query(`
        SELECT count(*)::INTEGER, strftime(min(played_at), '%Y-%m-%d'), strftime(max(played_at), '%Y-%m-%d'),
          count(DISTINCT artist_key)::INTEGER, count(DISTINCT album_key) FILTER (WHERE album <> '')::INTEGER,
          count(DISTINCT track_key)::INTEGER, count(DISTINCT day)::INTEGER, (max(day) - min(day) + 1)::INTEGER
        FROM scrobbles`);
      const t = await query(`SELECT mode(artist), count(*)::INTEGER c FROM scrobbles GROUP BY artist_key ORDER BY c DESC LIMIT 1`);
      const [total, first, last, artists, albums, tracks, days, span] = r.rows[0] as any[];
      setS({ total, first, last, artists, albums, tracks, days, span, topArtist: t.rows[0]?.[0] as string, topArtistPlays: t.rows[0]?.[1] as number });
    })();
  }, [version]);
  if (!s) return null;
  const items: [string, string][] = [
    ['Scrobbles', s.total.toLocaleString()],
    ['Since', s.first],
    ['Artists', s.artists.toLocaleString()],
    ['Albums', s.albums.toLocaleString()],
    ['Tracks', s.tracks.toLocaleString()],
    ['Days with plays', `${s.days.toLocaleString()} of ${s.span.toLocaleString()}`],
    ['Per day', (s.total / Math.max(1, s.span)).toFixed(1)],
    ['Top artist', `${s.topArtist} (${s.topArtistPlays.toLocaleString()})`],
  ];
  return (
    <div class="overview">
      {items.map(([k, v]) => (
        <div class="stat">
          <div class="k">{k}</div>
          <div class="v">{v}</div>
        </div>
      ))}
    </div>
  );
}
