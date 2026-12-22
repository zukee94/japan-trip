'use strict';
/* =====================================================================
   Map routes between destinations.
   - Each leg follows a real-looking path: land legs use a road route from
     the free OSRM service (trains too: roads run close to the rail lines),
     flights are an arc, ferries a gentle curve. Routes are cached per
     browser so OSRM is asked once per leg.
   - Line style follows the vehicle of the leg's travel activity (the same
     one the timeline shows): train ticks, solid road, dotted flight,
     dashed ferry, faint dashed + "לעדכן" when there is no travel activity.
   - Every line has a gray shadow and a white halo, and is shifted a few
     pixels to its right, so legs that share a road in opposite directions
     sit side by side instead of on top of each other.
   - Focused destination: only the arriving and leaving legs are drawn,
     each with a marker travelling along it.
   Uses Leaflet and the planner's globals (trip, ui, destsSorted, …).
   ===================================================================== */
const ROUTE_KEY = 'tripplanner.v1.route.';
const LEG_STYLE = {train: 'train', transport: 'train', car: 'road', flight: 'flight', ferry: 'ferry'};

/* The travel activity of a leg: on arrival day at `to`, or on the last day at `from`. */
function legTransit(from, to) {
  return trip.activities.filter(a => TRANSIT.has(a.type) && (
    (a.destId === to.id && a.date === to.arrive) || (a.destId === from.id && a.date === depart(from))
  )).sort(compareActs)[0] || null;
}

/* ---------- geometry ---------- */
function arcPath(a, b, bend, n = 48) {
  // quadratic curve in lat/lon, bent to the right of the direction of travel
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1];
  const c = [mx + dy * bend, my - dx * bend];
  return Array.from({length: n + 1}, (_, i) => {
    const t = i / n, u = 1 - t;
    return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]];
  });
}
async function roadPath(a, b) {
  const key = ROUTE_KEY + [a[0], a[1], b[0], b[1]].map(n => (+n).toFixed(4)).join(',');
  try { const c = localStorage.getItem(key); if (c) return JSON.parse(c); } catch {}
  const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${a[1]},${a[0]};${b[1]},${b[0]}?overview=simplified&geometries=geojson`);
  if (!r.ok) throw new Error('osrm ' + r.status);
  const j = await r.json();
  const pts = j.routes?.[0]?.geometry?.coordinates?.map(([lon, lat]) => [+lat.toFixed(5), +lon.toFixed(5)]);
  if (!pts || pts.length < 2) throw new Error('no route');
  try { localStorage.setItem(key, JSON.stringify(pts)); } catch {}
  return pts;
}

/* ---------- the optional offset plugin (side-by-side lanes) ---------- */
let offsetP = null;
function ensureOffset() {
  if (L.Polyline.prototype.setOffset) return Promise.resolve();
  return offsetP ||= new Promise(res => {
    const s = document.createElement('script');
    s.src = 'https://unpkg.com/leaflet-polylineoffset@1.1.1/leaflet.polylineoffset.js';
    s.onload = s.onerror = () => res(); s.dataset.leaflet = '1';
    document.head.append(s);
  });
}

/* ---------- drawing ---------- */
function legLayers(pts, style, color, strong = true) {
  const off = style === 'flight' ? 0 : 4;
  const o = extra => ({interactive: false, lineCap: 'round', lineJoin: 'round', offset: off, ...extra});
  const ls = [
    L.polyline(pts, o({color: '#000', opacity: .16, weight: 13})),
    L.polyline(pts, o({color: '#fff', opacity: 1, weight: 9})),
  ];
  if (style === 'train') ls.push(L.polyline(pts, o({color, weight: 5})), L.polyline(pts, o({color: '#fff', weight: 1.6, dashArray: '3 6', lineCap: 'butt'})));
  else if (style === 'road') ls.push(L.polyline(pts, o({color, weight: 5})));
  else if (style === 'flight') ls.push(L.polyline(pts, o({color, weight: 3.5, dashArray: '1 8'})));
  else if (style === 'ferry') ls.push(L.polyline(pts, o({color, weight: 4, dashArray: '9 7'})));
  else ls.push(L.polyline(pts, o({color, weight: 4, dashArray: '6 8', opacity: strong ? .75 : .5})));
  return ls;
}
/* point + screen angle at a fraction of the path's length */
function alongPath(map, pts, f) {
  const px = pts.map(p => map.project(p, 10));
  const seg = []; let tot = 0;
  for (let i = 1; i < px.length; i++) { const d = px[i].distanceTo(px[i - 1]); seg.push(d); tot += d; }
  let want = tot * f;
  for (let i = 1; i < px.length; i++) {
    if (want <= seg[i - 1] || i === px.length - 1) {
      const t = seg[i - 1] ? Math.min(1, want / seg[i - 1]) : 0;
      const a = px[i - 1], b = px[i];
      const p = L.point(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
      return {latlng: map.unproject(p, 10), angle: Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI};
    }
    want -= seg[i - 1];
  }
}
function decorations(map, leg) {
  const out = [];
  const ar = alongPath(map, leg.pts, .6);
  if (ar) out.push(L.marker(ar.latlng, {interactive: false, keyboard: false, zIndexOffset: -500,
    icon: L.divIcon({className: 'rt-arrow', iconSize: [18, 18], iconAnchor: [9, 9],
      html: `<svg viewBox="-9 -9 18 18" style="transform:rotate(${ar.angle}deg)"><path d="M-4 -5L4 0L-4 5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`})}));
  const ch = alongPath(map, leg.pts, .35);
  if (ch) {
    const a = leg.act;
    out.push(L.marker(ch.latlng, {keyboard: false, zIndexOffset: -400, title: a ? a.title : 'אין עדיין פעילות נסיעה בין היעדים',
      icon: L.divIcon({className: '', iconSize: null,
        html: a ? `<div class="rt-chip" style="--c:${leg.color}" data-open="${a.id}">${ico(a.type)}</div>`
                : `<div class="rt-chip todo" style="--c:${leg.color}">לעדכן</div>`})}));
  }
  return out;
}

function makeLeg(from, to) {
  const act = legTransit(from, to);
  const style = act ? LEG_STYLE[act.type] || 'road' : 'none';
  const a = [from.lat, from.lon], b = [to.lat, to.lon];
  const pts = style === 'flight' ? arcPath(a, b, .22) : style === 'ferry' ? arcPath(a, b, .12) : arcPath(a, b, .06);
  return {from, to, act, style, color: from.color, pts, land: style !== 'flight' && style !== 'ferry'};
}

/* Draw one leg; land legs are redrawn once their road route arrives. */
function drawLeg(map, leg, group, onPath) {
  const paint = () => {
    group.clearLayers();
    legLayers(leg.pts, leg.style, leg.color).forEach(l => group.addLayer(l));
    decorations(map, leg).forEach(m => group.addLayer(m));
    onPath?.(leg.pts);
  };
  paint();
  if (leg.land) roadPath([leg.from.lat, leg.from.lon], [leg.to.lat, leg.to.lon])
    .then(pts => { if (map === mapInst) { leg.pts = pts; paint(); } })
    .catch(() => {}); // keep the gentle curve if routing is unavailable
}

/* A marker that keeps travelling along a path (focus mode). */
function travel(map, leg, color, layer = map, dur = 4200) {
  const m = L.marker(leg.pts[0], {interactive: false, keyboard: false, zIndexOffset: 500,
    icon: L.divIcon({className: '', iconSize: [22, 22], iconAnchor: [11, 11], html: `<div class="rt-mover" style="--c:${color}"></div>`})}).addTo(layer);
  const start = performance.now();
  const step = now => {
    if (m._dead || map !== mapInst || !map._container?.isConnected) return;
    if (!m._map) { requestAnimationFrame(step); return; } // hidden with its day: wait
    const f = ((now - start) % (dur + 700)) / dur;
    const p = alongPath(map, leg.pts, Math.min(1, f));
    if (p) m.setLatLng(p.latlng);
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return m;
}

function drawRoutes(map, ds) {
  ensureOffset().then(() => { if (map === mapInst) drawRoutes0(map, ds); });
}
function drawRoutes0(map, ds) {
  const group = () => L.layerGroup().addTo(map);
  if (!ui.dest) {
    const list = ds.filter(hasCoords);
    for (let i = 1; i < list.length; i++) drawLeg(map, makeLeg(list[i - 1], list[i]), group());
    return;
  }
  // Focus: the leg that gets here and the one that leaves, each animated.
  const all = destsSorted(), k = all.findIndex(d => d.id === ui.dest), d = all[k];
  if (!d) return;
  const prev = all[k - 1], next = all[k + 1];
  const pts = [d, prev, next].filter(x => x && hasCoords(x));
  FOCUS.legs = [];
  const rows = [];
  if (prev) rows.push(['הגעה מ' + prev.name, prev, d, prev, d.arrive]);
  if (next) rows.push(['יציאה ל' + next.name, d, next, next, depart(d)]);
  const legend = rows.map(([label, a, b, other, day]) => {
    const act = legTransit(a, b), g = group(); // shown only on its own day once a day is picked
    FOCUS.legs.push({day, group: g});
    if (hasCoords(other)) L.marker([other.lat, other.lon], {zIndexOffset: 800, title: other.name,
      icon: L.divIcon({className: '', html: `<div class="pin dim" style="${cvars(other.color)}" data-edit-dest="${other.id}"><span>${all.indexOf(other) + 1}</span></div>`, iconSize: [34, 34], iconAnchor: [17, 40]})}).addTo(g);
    if (hasCoords(a) && hasCoords(b)) {
      const leg = makeLeg(a, b), lg = L.layerGroup().addTo(g);
      let started = false;
      drawLeg(map, leg, lg, () => { if (!started) { started = true; travel(map, leg, leg.color, g); } });
    }
    const where = !hasCoords(a) || !hasCoords(b) ? ' <em>(חסר מיקום ליעד)</em>' : '';
    return `<div class="rt-row" data-legday="${day}" style="--c:${a.color}">${act ? `<span class="rt-chip sm" style="--c:${a.color}">${ico(act.type)}</span><b>${esc(label)}</b><span>${esc(act.title)}</span>`
      : `<span class="rt-chip sm todo" style="--c:${a.color}">?</span><b>${esc(label)}</b><span>לעדכן</span>`}${where}</div>`;
  }).join('');
  if (legend) {
    const box = L.control({position: 'bottomleft'});
    box.onAdd = () => { const el = L.DomUtil.create('div', 'rt-legend rt-legs'); el.dir = 'rtl'; el.innerHTML = legend; L.DomEvent.disableClickPropagation(el); return el; };
    box.addTo(map);
  }
  if (FOCUS.dest?.id !== d.id) FOCUS.day = null; // a new destination starts with all days
  FOCUS.map = map; FOCUS.dest = d; FOCUS.userMoved = false;
  ['mousedown', 'wheel', 'touchstart'].forEach(ev => map.getContainer().addEventListener(ev, () => FOCUS.userMoved = true, {passive: true})); FOCUS.fitPts = pts.map(x => [x.lat, x.lon]);
  paintFocusActs(true);
  findGhosts(d);
}

/* =====================================================================
   Activities of the focused destination: pins with the activity's icon,
   one line per day (its own shade of the destination color, labelled
   with the weekday), "ghost" pins at an approximate spot for activities
   that have no location, and the list in the side panel.
   Ghost spots come from an OpenStreetMap search of the activity title
   near the destination. They are never saved into the trip — only
   remembered in this browser — so saved versions are not affected.
   ===================================================================== */
const GHOST_KEY = 'tripplanner.v1.ghost4.';
const FOCUS = {map: null, dest: null, day: null, layers: {}, markers: {}, ghosts: {}, fitPts: [], searching: 0};

function shade(hex, t) { // t < 0 darker, t > 0 lighter
  const n = parseInt(hex.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255];
  const m = t < 0 ? 0 : 255, k = Math.abs(t);
  return '#' + c.map(v => Math.round(v + (m - v) * k).toString(16).padStart(2, '0')).join('');
}
const dayShades = (color, n) => Array.from({length: n}, (_, i) => shade(color, n === 1 ? 0 : -.38 + .62 * i / (n - 1)));

/* The destination's activities, grouped: [{day, color, list}], unscheduled last (day = ''). */
function focusGroups(d) {
  const mine = trip.activities.filter(a => a.destId === d.id);
  const dated = mine.filter(a => a.date && a.mode !== 'none');
  const days = [...new Set(dated.map(a => a.date))].sort(), cols = dayShades(d.color, days.length);
  const g = days.map((day, i) => ({day, color: cols[i], list: dated.filter(a => a.date === day).sort(compareActs)}));
  const loose = mine.filter(a => !a.date || a.mode === 'none');
  if (loose.length) g.push({day: '', color: '#868e96', list: loose.sort((a, b) => a.title.localeCompare(b.title, 'he'))});
  return g;
}
const exactSpot = a => a.lat != null && a.lon != null ? [+a.lat, +a.lon] : null;
const ghostQuery = a => (a.place && !parseMapsLink(a.place) ? a.place : a.title).trim();
const wantsGhost = a => !exactSpot(a) && !TRANSIT.has(a.type) && ghostQuery(a).length > 1;
function ghostKey(d, a) { return GHOST_KEY + d.id + '|' + ghostQuery(a).toLowerCase(); }
function spotOf(d, a) {
  const e = exactSpot(a); if (e) return {ll: e, ghost: false};
  if (!wantsGhost(a)) return null;
  try { const g = JSON.parse(localStorage.getItem(ghostKey(d, a)) || 'null'); if (g && !g.miss) return {ll: [g.lat, g.lon], ghost: true, label: g.label}; } catch {}
  return null;
}
const MISS_DAYS = 7; // look again for activities that weren't found, after a week
function ghostKnown(d, a) {
  try { const g = JSON.parse(localStorage.getItem(ghostKey(d, a)) || 'null'); return g && (!g.miss || Date.now() - (g.at || 0) < MISS_DAYS * 864e5); } catch { return false; }
}

/* An approximate spot for a free-text title, near destination d (within ~40 km).
   Titles are often Hebrew spellings of Japanese names ("אראשימאמה"), so the
   Hebrew is turned into rough Latin letters ("arashimama") and searched with
   Photon, a free OpenStreetMap search that forgives spelling mistakes.
   Latin parts of the title ("Tenryu-ji") are searched as they are. */
const GENERIC_HE = /(^|\s)(ה|ב|ו|ל)?(מקדש|רובע|גשר|חנויות|אזור|רחובות|רחוב|קניות|סמטאות|פגודה|שוק|מרכז|העיר|יער|במבוק|נהר|טירת|טירה|שערים|אדומים|הכנת|סדנת|סדנה|מקלות|אכילה|סכינים|הזהב|ביקור|סיור|ארוחת|ארוחה|תצפית|מוזיאון|פארק|גן|מסעדה|מלון)(?=\s|$)/g;
const kmFrom = (d, lat, lon) => Math.hypot((lat - d.lat) * 111, (lon - d.lon) * 111 * Math.cos(d.lat * Math.PI / 180));
function heLatin(w, vav = 'u') {
  const L = [...w.replace(/[׳`’]/g, "'")]; let o = '';
  for (let i = 0; i < L.length; i++) {
    const c = L[i], n = L[i + 1], first = i === 0, last = i === L.length - 1;
    if (n === "'") { o += ({ג: 'j', צ: 'ch', ז: 'zh', ת: 't'})[c] || ''; i++; continue; }
    o += ({א: 'a', ב: 'b', ג: 'g', ד: 'd', ז: 'z', ח: 'h', ט: 't', כ: 'k', ך: 'k', ק: 'k', ל: 'l', מ: 'm', ם: 'm', נ: 'n', ן: 'n',
      ס: 's', ע: 'a', צ: 'ts', ץ: 'ts', ר: 'r', ש: 'sh', ת: 't', ף: 'f'})[c]
      ?? (c === 'ה' ? (last ? 'a' : 'h') : c === 'ו' ? (n === 'ו' ? (i++, 'w') : first ? 'v' : vav)
        : c === 'י' ? (first || /[אוי]/.test(n || '') ? 'y' : 'i') : c === 'פ' ? (first ? 'f' : 'p') : c);
  }
  return o;
}
const PHOTON_GOOD = /^(tourism|historic|amenity|leisure|shop|place|natural|waterway|landuse|building|man_made)$/;
let photonAt = 0;
async function photon(q, d) {
  const wait = photonAt + 1100 - Date.now(); if (wait > 0) await new Promise(r => setTimeout(r, wait));
  photonAt = Date.now();
  const j = await (await fetch(`https://photon.komoot.io/api/?limit=6&lat=${d.lat}&lon=${d.lon}&q=${encodeURIComponent(q)}`)).json();
  const near = (j.features || []).filter(f => kmFrom(d, f.geometry.coordinates[1], f.geometry.coordinates[0]) < 40);
  const f = near.find(f => PHOTON_GOOD.test(f.properties.osm_key)) || near[0];
  return f && {lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], label: f.properties.name || q};
}
async function ghostLookup(q, d) {
  const latin = (q.match(/[A-Za-z][A-Za-z0-9'’\- ]{2,}/g) || []).map(s => s.trim()).filter(s => s.length > 2);
  const heWords = q.replace(/[A-Za-z][A-Za-z0-9'’\- ,]*/g, ' ').replace(/[-–,/()]/g, ' ').replace(GENERIC_HE, ' ').replace(GENERIC_HE, ' ')
    .split(/\s+/).filter(w => /[\u0590-\u05ff]/.test(w) && w.length > 1);
  const asU = heWords.map(w => heLatin(w, 'u')), asO = heWords.map(w => heLatin(w, 'o')); // ו is "u" or "o"
  const tries = [...latin, asU.join(' '), asO.join(' '), ...asU.filter(w => w.length > 3), ...asO.filter(w => w.length > 3)];
  let failed = 0;
  for (const t of [...new Set(tries)].filter(Boolean)) {
    try { const h = await photon(t, d); if (h) return h; } catch { failed++; }
  }
  if (failed && failed === new Set(tries.filter(Boolean)).size) throw new Error('offline');
  return null;
}

/* Look up ghost spots one by one (OpenStreetMap asks for at most 1 request a second). */
async function findGhosts(d) {
  if (!hasCoords(d)) return;
  const todo = trip.activities.filter(a => a.destId === d.id && wantsGhost(a) && !ghostKnown(d, a));
  const seen = new Set();
  const run = ++FOCUS.searching;
  for (const a of todo) {
    const key = ghostKey(d, a);
    if (seen.has(key)) continue; seen.add(key);
    if (run !== FOCUS.searching || FOCUS.dest?.id !== d.id) return; // focus moved on
    renderFocusSide(`מאתר מיקום משוער: ${ghostQuery(a)}…`);
    let val;
    try {
      const h = await ghostLookup(ghostQuery(a), d);
      val = h ? {lat: +(+h.lat).toFixed(6), lon: +(+h.lon).toFixed(6), label: h.label} : {miss: true, at: Date.now()};
    } catch { val = null; } // network trouble: try again next time
    if (val) try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
    if (FOCUS.dest?.id === d.id && FOCUS.map === mapInst) paintFocusActs(false);
  }
  if (run === FOCUS.searching && FOCUS.dest?.id === d.id && FOCUS.map === mapInst) {
    if (todo.length && !FOCUS.userMoved) paintFocusActs(true); // zoom to the new spots, unless the map was moved meanwhile
    else renderFocusSide();
  }
}

function actPin(a, color, ghost) {
  return L.marker(ghost ? ghost : [a.lat, a.lon], {keyboard: false, title: a.title, zIndexOffset: ghost ? 550 : 600,
    icon: L.divIcon({className: '', iconSize: [28, 28], iconAnchor: [14, 14],
      html: `<div class="act-dot${ghost ? ' guess' : ''}" style="--c:${color}" data-mact="${a.id}">${ico(a.type)}</div>`})});
}

/* Draw (or redraw) every day group on the map. */
function paintFocusActs(fit) {
  const map = FOCUS.map, d = FOCUS.dest;
  if (!map || map !== mapInst) return;
  Object.values(FOCUS.layers).forEach(g => map.removeLayer(g));
  if (FOCUS.mover) FOCUS.mover._dead = true;
  FOCUS.layers = {}; FOCUS.markers = {}; FOCUS.paths = {}; FOCUS.mover = null;
  const all = [];
  focusGroups(d).forEach(({day, color, list}) => {
    const g = FOCUS.layers[day || 'loose'] = L.layerGroup();
    const spots = list.map(a => ({a, s: spotOf(d, a)})).filter(x => x.s);
    if (day) for (let i = 1; i < spots.length; i++) { // the day's route, dashed where a spot is a guess
      const p = spots[i - 1], q = spots[i], seg = [p.s.ll, q.s.ll], guess = p.s.ghost || q.s.ghost;
      g.addLayer(L.polyline(seg, {color: '#fff', weight: 7, opacity: .95, interactive: false}));
      g.addLayer(L.polyline(seg, {color, weight: 3, interactive: false, dashArray: guess ? '5 7' : null}));
    }
    spots.forEach(({a, s}) => { const m = actPin(a, color, s.ghost && s.ll); g.addLayer(m); FOCUS.markers[a.id] = m; all.push(s.ll); });
    if (day && spots.length > 1) FOCUS.paths[day] = {pts: spots.map(x => x.s.ll), color};
    if (day && spots.length) {
      const ll = spots.map(x => x.s.ll), at = ll.length > 1 ? alongPath(map, ll, .5).latlng : L.latLng(ll[0]);
      g.addLayer(L.marker(at, {interactive: false, keyboard: false, zIndexOffset: 700,
        icon: L.divIcon({className: '', iconSize: null, html: `<div class="day-tag${ll.length > 1 ? '' : ' up'}" style="--c:${color}">${fmtDow(day)}</div>`})}));
    }
  });
  applyFocusDay(false);
  if (fit) {
    const pts = all.length ? all : FOCUS.fitPts;
    if (pts.length > 1) map.fitBounds(pts, {padding: [60, 60], maxZoom: 15, animate: false});
    else if (pts.length === 1) map.setView(pts[0], 14, {animate: false});
  }
  renderFocusSide();
}

/* Show one day only (FOCUS.day) or all of them, on the map and in the list. */
function applyFocusDay(fit = true) {
  const map = FOCUS.map; if (!map) return;
  const want = FOCUS.day;
  Object.entries(FOCUS.layers).forEach(([k, g]) => (!want || k === want) ? g.addTo(map) : map.removeLayer(g));
  // arriving / leaving trips: only on the day they happen
  (FOCUS.legs || []).forEach(l => (!want || l.day === want) ? l.group.addTo(map) : map.removeLayer(l.group));
  const box = map.getContainer().querySelector('.rt-legs');
  if (box) {
    box.querySelectorAll('[data-legday]').forEach(row => row.hidden = !!want && row.dataset.legday !== want);
    box.hidden = !box.querySelector('[data-legday]:not([hidden])');
  }
  // a dot travelling along the chosen day's route
  if (FOCUS.mover) { FOCUS.mover._dead = true; FOCUS.mover.remove(); FOCUS.mover = null; }
  const path = want && FOCUS.paths?.[want];
  if (path) FOCUS.mover = travel(map, {pts: path.pts}, path.color, FOCUS.layers[want], 2600 + 900 * path.pts.length);
  if (fit && want && FOCUS.layers[want]) {
    const pts = []; FOCUS.layers[want].eachLayer(l => { if (l instanceof L.Marker && l.options.title) pts.push(l.getLatLng()); });
    if (pts.length > 1) map.flyToBounds(pts, {padding: [60, 60], maxZoom: 16, duration: .6});
    else if (pts.length === 1) map.flyTo(pts[0], 15, {duration: .6});
  } else if (fit && !want) paintFocusActs(true);
}

/* The side panel while a destination is focused. */
function renderFocusSide(busy) {
  const side = $('.map-side'), d = FOCUS.dest;
  if (!side || !d || ui.dest !== d.id) return;
  const groups = focusGroups(d);
  const rows = groups.map(({day, color, list}) => {
    const key = day || 'loose', open = !FOCUS.day || FOCUS.day === key;
    return `<section class="fs-day${open ? '' : ' shut'}${FOCUS.day === key ? ' solo' : ''}" style="--c:${color}">
      <button type="button" class="fs-head" data-mday="${key}" title="${FOCUS.day === key ? 'הצגת כל הימים' : 'רק היום הזה'}">
        <i></i><b>${day ? `${fmtDow(day)} · ${fmtShort(day)}` : 'לא משובצים'}</b><span>${list.length}</span></button>
      ${open ? `<ul>${list.map(a => {
        const s = spotOf(d, a);
        const tag = s ? (s.ghost ? '<em class="fs-tag g">משוער</em>' : '') : `<em class="fs-tag n">${TRANSIT.has(a.type) ? 'נסיעה' : 'ללא מיקום'}</em>`;
        return `<li class="${s ? '' : 'nopin'}" data-mact="${a.id}"><span class="ci${s?.ghost ? ' guess' : ''}">${ico(a.type)}</span>
          <span class="tt"><span>${esc(a.title)}</span><small>${day && a.mode !== 'none' ? esc(a.mode === 'part' ? PARTS[a.part].label : timeTxt(a)) : ''}</small></span>${tag}
          <button type="button" class="icon-btn" data-open="${a.id}" title="עריכה">${ico('pencil')}</button></li>`;
      }).join('')}</ul>` : ''}</section>`;
  }).join('');
  side.innerHTML = `<div class="fs-top" style="${cvars(d.color)}"><button type="button" class="btn" data-dest-tl="">${ico('arrow', 'flip')}כל המסלול</button>
      <b>${esc(d.name)}</b></div>
    <p class="hint">לחיצה על תאריך מציגה רק אותו; לחיצה נוספת מחזירה את כל הימים.</p>
    ${rows || '<p class="hint">אין עדיין פעילויות ביעד הזה.</p>'}
    <p class="hint fs-busy">${busy ? esc(busy) : 'פינים שקופים הם מיקום משוער לפי חיפוש שם הפעילות ב־OpenStreetMap. כדי לקבוע מיקום מדויק, ערכו את הפעילות והדביקו קישור מגוגל מפות.'}</p>`;
}
document.addEventListener('click', e => {
  const h = e.target.closest('[data-mday]');
  if (h && h.closest('.map-side')) { FOCUS.day = FOCUS.day === h.dataset.mday ? null : h.dataset.mday; renderFocusSide(); applyFocusDay(); return; }
  const row = e.target.closest('[data-mact]');
  if (!row || e.target.closest('[data-open]')) return;
  const id = row.dataset.mact, m = FOCUS.markers[id];
  if (row.closest('#map')) { // a pin: highlight its row in the list
    const li = $(`.map-side li[data-mact="${id}"]`);
    if (li) { li.scrollIntoView({block: 'nearest', behavior: 'smooth'}); li.classList.add('hl'); setTimeout(() => li.classList.remove('hl'), 1400); }
    else openActivity(id);
    return;
  }
  if (!m) { openActivity(id); return; } // no spot at all: edit it
  FOCUS.map.flyTo(m.getLatLng(), Math.max(FOCUS.map.getZoom(), 15), {duration: .6});
  const el = m.getElement()?.firstElementChild;
  if (el) { el.classList.add('hl'); setTimeout(() => el.classList.remove('hl'), 1600); }
});
