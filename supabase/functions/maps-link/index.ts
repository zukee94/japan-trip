// Supabase Edge Function "maps-link".
// Follows a Google Maps short share link (maps.app.goo.gl/…) and returns the
// full Google Maps address it leads to, which holds the coordinates.
// Browsers can't read that redirect themselves, so the planner asks here.
// Only Google Maps links are accepted and followed, so this can't be used
// to fetch other sites. Deployed with "Verify JWT" off (the site calls it
// with the public publishable key, which is not a JWT).
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {status, headers: {...CORS, 'Content-Type': 'application/json'}});

const isShort = (u: URL) =>
  u.protocol === 'https:' && (u.hostname === 'maps.app.goo.gl' || (u.hostname === 'goo.gl' && u.pathname.startsWith('/maps')));
const isGoogleMaps = (u: URL) =>
  u.protocol === 'https:' && (isShort(u) || /^(www\.)?google\.[a-z.]+$/.test(u.hostname) || /^maps\.google\.[a-z.]+$/.test(u.hostname));

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', {headers: CORS});
  let url: URL;
  try { url = new URL(new URL(req.url).searchParams.get('u') ?? ''); } catch { return reply({error: 'bad link'}, 400); }
  if (!isShort(url)) return reply({error: 'only Google Maps short links'}, 400);
  let cur = url;
  for (let i = 0; i < 5; i++) {
    const r = await fetch(cur.href, {redirect: 'manual', headers: {'User-Agent': 'Mozilla/5.0'}});
    await r.body?.cancel();
    const loc = r.headers.get('location');
    if (!loc) break;
    const next = new URL(loc, cur);
    if (!isGoogleMaps(next)) return reply({error: 'not a Google Maps link'}, 400);
    cur = next;
    if (!isShort(cur)) break; // reached the full address
  }
  return reply({url: cur.href});
});
