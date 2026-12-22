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
function travel(map, leg, color) {
  const m = L.marker(leg.pts[0], {interactive: false, keyboard: false, zIndexOffset: 500,
    icon: L.divIcon({className: '', iconSize: [22, 22], iconAnchor: [11, 11], html: `<div class="rt-mover" style="--c:${color}"></div>`})}).addTo(map);
  const start = performance.now(), dur = 4200;
  const step = now => {
    if (map !== mapInst || !map._container?.isConnected) return;
    const f = ((now - start) % (dur + 700)) / dur;
    const p = alongPath(map, leg.pts, Math.min(1, f));
    if (p) m.setLatLng(p.latlng);
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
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
  [prev, next].forEach(x => {
    if (!x || !hasCoords(x)) return;
    L.marker([x.lat, x.lon], {zIndexOffset: 800, title: x.name,
      icon: L.divIcon({className: '', html: `<div class="pin dim" style="${cvars(x.color)}" data-edit-dest="${x.id}"><span>${all.indexOf(x) + 1}</span></div>`, iconSize: [34, 34], iconAnchor: [17, 40]})}).addTo(map);
  });
  const rows = [];
  if (prev) rows.push(['הגעה מ' + prev.name, prev, d]);
  if (next) rows.push(['יציאה ל' + next.name, d, next]);
  const legend = rows.map(([label, a, b]) => {
    const act = legTransit(a, b);
    if (hasCoords(a) && hasCoords(b)) {
      const leg = makeLeg(a, b);
      let started = false;
      drawLeg(map, leg, group(), () => { if (!started) { started = true; travel(map, leg, leg.color); } });
    }
    const where = !hasCoords(a) || !hasCoords(b) ? ' <em>(חסר מיקום ליעד)</em>' : '';
    return `<div class="rt-row" style="--c:${a.color}">${act ? `<span class="rt-chip sm" style="--c:${a.color}">${ico(act.type)}</span><b>${esc(label)}</b><span>${esc(act.title)}</span>`
      : `<span class="rt-chip sm todo" style="--c:${a.color}">?</span><b>${esc(label)}</b><span>לעדכן</span>`}${where}</div>`;
  }).join('');
  if (legend) {
    const box = L.control({position: 'bottomleft'});
    box.onAdd = () => { const el = L.DomUtil.create('div', 'rt-legend'); el.dir = 'rtl'; el.innerHTML = legend; L.DomEvent.disableClickPropagation(el); return el; };
    box.addTo(map);
  }
  const spots = drawActivitySpots(map, d);
  const all2 = [...pts.map(x => [x.lat, x.lon]), ...spots];
  if (spots.length) map.fitBounds(spots.length > 1 ? spots : [...spots, [d.lat, d.lon]].filter(p => p[0] != null), {padding: [60, 60], maxZoom: 15, animate: false});
  else if (all2.length > 1) map.fitBounds(all2, {padding: [70, 70], animate: false});
}

/* ---------- activities of the focused destination ---------- */
function shade(hex, t) { // t < 0 darker, t > 0 lighter
  const n = parseInt(hex.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255];
  const m = t < 0 ? 0 : 255, k = Math.abs(t);
  return '#' + c.map(v => Math.round(v + (m - v) * k).toString(16).padStart(2, '0')).join('');
}
const dayShades = (color, n) => Array.from({length: n}, (_, i) => shade(color, n === 1 ? 0 : -.38 + .62 * i / (n - 1)));
function actDot(a, color, dim) {
  return L.marker([a.lat, a.lon], {keyboard: false, title: a.title, zIndexOffset: 600,
    icon: L.divIcon({className: '', iconSize: [26, 26], iconAnchor: [13, 13],
      html: `<div class="act-dot${dim ? ' dim' : ''}" style="--c:${color}" data-open="${a.id}">${ico(a.type)}</div>`})});
}
function drawActivitySpots(map, d) {
  const mine = trip.activities.filter(a => a.destId === d.id && a.lat != null && a.lon != null);
  if (!mine.length) return [];
  const days = [...new Set(mine.filter(a => a.date && a.mode !== 'none').map(a => a.date))].sort();
  const cols = dayShades(d.color, days.length), colOf = Object.fromEntries(days.map((x, i) => [x, cols[i]]));
  const layers = {}; // day -> layer group (for the day filter)
  days.forEach(day => {
    const g = layers[day] = L.layerGroup().addTo(map), c = colOf[day];
    const list = mine.filter(a => a.date === day && a.mode !== 'none').sort(compareActs);
    const ll = list.map(a => [a.lat, a.lon]);
    if (ll.length > 1) {
      g.addLayer(L.polyline(ll, {color: '#fff', weight: 7, opacity: .95, interactive: false, lineJoin: 'round'}));
      g.addLayer(L.polyline(ll, {color: c, weight: 3, interactive: false, lineJoin: 'round'}));
    }
    list.forEach(a => g.addLayer(actDot(a, c)));
    const at = ll.length > 1 ? alongPath(map, ll, .5).latlng : L.latLng(ll[0]);
    g.addLayer(L.marker(at, {interactive: false, keyboard: false, zIndexOffset: 700,
      icon: L.divIcon({className: '', iconSize: null, html: `<div class="day-tag${ll.length > 1 ? '' : ' up'}" style="--c:${c}">${fmtDow(day)}</div>`})}));
  });
  const loose = mine.filter(a => !a.date || a.mode === 'none');
  if (loose.length) { const g = layers.loose = L.layerGroup().addTo(map); loose.forEach(a => g.addLayer(actDot(a, d.color, true))); }
  // day filter inside the legend
  const box = L.control({position: 'topleft'});
  box.onAdd = () => {
    const el = L.DomUtil.create('div', 'rt-legend day-filter'); el.dir = 'rtl';
    el.innerHTML = days.map(x => `<button type="button" data-day="${x}" style="--c:${colOf[x]}"><i></i>${fmtDow(x)} · ${fmtShort(x)}</button>`).join('')
      + (loose.length ? `<button type="button" data-day="loose" style="--c:#adb5bd"><i></i>לא משובצים</button>` : '');
    L.DomEvent.disableClickPropagation(el);
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-day]'); if (!b) return;
      e.stopPropagation();
      const solo = !b.classList.contains('solo');
      el.querySelectorAll('button').forEach(x => x.classList.toggle('solo', solo && x === b));
      Object.entries(layers).forEach(([k, g]) => (solo && k !== b.dataset.day) ? map.removeLayer(g) : g.addTo(map));
    });
    return el;
  };
  box.addTo(map);
  return mine.map(a => [a.lat, a.lon]);
}
