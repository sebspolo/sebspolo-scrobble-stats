// Shareable state in the URL hash: #u=user&tab=explore&q=<json>
export function readHash(): Record<string, string> {
  const out: Record<string, string> = {};
  const h = new URLSearchParams(location.hash.slice(1));
  h.forEach((v, k) => (out[k] = v));
  return out;
}

export function writeHash(patch: Record<string, string | undefined>) {
  const h = new URLSearchParams(location.hash.slice(1));
  for (const [k, v] of Object.entries(patch)) {
    if (v == null || v === '') h.delete(k);
    else h.set(k, v);
  }
  history.replaceState(null, '', '#' + h.toString());
}
