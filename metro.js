'use strict';
/* =====================================================================
   Metro-line timeline.
   - renderMetroTrip(): the whole trip, one station per destination.
   - renderMetroDest(id): one destination, one station per time slot;
     activities whose times overlap share a single station.
   Stations are laid out in rows that snake (right→left, then left→right),
   and the line, U-turns and travel labels are drawn in an SVG overlay
   measured after layout.
   Uses the planner's globals (trip, ui, destsSorted, acts, span, …).
   ===================================================================== */

/* Japanese names + 2-letter codes for known places, matched against the destination name. */
const JP_PLACES = [
  [['טוקיו', 'tokyo'], '東京', 'TK'], [['קיוטו', 'kyoto'], '京都', 'KY'], [['אוסקה', 'osaka'], '大阪', 'OS'],
  [['נארה', 'nara'], '奈良', 'NR'], [['הירושימה', 'hiroshima'], '広島', 'HR'], [['מיאג\'ימה', 'miyajima'], '宮島', 'MJ'],
  [['קוואגוצ\'יקו', 'kawaguchiko'], '河口湖', 'FJ'], [['פוג\'י', 'fuji'], '富士山', 'FJ'], [['היטה', 'hita'], '日田', 'HT'],
  [['יופואין', 'יופוין', 'yufuin'], '由布院', 'YF'], [['בפו', 'beppu'], '別府', 'BP'], [['האלפים', 'alps'], '日本アルプス', 'JA'],
  [['טאקאיאמה', 'טקאיאמה', 'takayama'], '高山', 'TY'], [['שיראקאווה', 'shirakawa'], '白川郷', 'SK'], [['קנאזאווה', 'kanazawa'], '金沢', 'KZ'],
  [['מצומוטו', 'matsumoto'], '松本', 'MT'], [['נאגאנו', 'nagano'], '長野', 'NN'], [['ניקו', 'nikko'], '日光', 'NK'],
  [['הקונה', 'hakone'], '箱根', 'HK'], [['קמאקורה', 'kamakura'], '鎌倉', 'KM'], [['יוקוהמה', 'yokohama'], '横浜', 'YK'],
  [['נגויה', 'nagoya'], '名古屋', 'NG'], [['הימג\'י', 'himeji'], '姫路', 'HM'], [['קובה', 'kobe'], '神戸', 'KB'],
  [['פוקואוקה', 'fukuoka'], '福岡', 'FK'], [['נגסאקי', 'nagasaki'], '長崎', 'NS'], [['סאפורו', 'sapporo'], '札幌', 'SP'],
  [['אוקינאווה', 'okinawa'], '沖縄', 'OK'], [['קומאמוטו', 'kumamoto'], '熊本', 'KU'], [['קויאסאן', 'koyasan'], '高野山', 'KO'],
];
const TRANSIT = new Set(['train', 'transport', 'car', 'flight', 'ferry']);
const normHe = s => String(s || '').toLowerCase().replace(/[׳`’]/g, "'");
function jpOf(name) {
  const n = normHe(name);
  const hit = JP_PLACES.find(([keys]) => keys.some(k => n.includes(normHe(k))));
  return hit ? {jp: hit[1], code: hit[2]} : {jp: '', code: ''};
}
/* "טוקיו - חלק 2" → main "טוקיו", sub "חלק 2" */
function splitName(name) {
  const m = String(name).split(/\s+[-–—]\s+/);
  return {main: m[0], sub: m.slice(1).join(' · ')};
}
const dm = iso => `${+iso.slice(8, 10)}.${+iso.slice(5, 7)}`;
const ltr = s => `<bdi dir="ltr">${s}</bdi>`;
const pad2 = n => String(n).padStart(2, '0');

/* ---------- the whole trip ---------- */
function tripStations() {
  const ds = destsSorted().filter(d => !isHidden(d.id));
  const all = trip.activities.filter(a => !isHidden(a.destId));
  return ds.map((d, i) => {
    const {main, sub} = splitName(d.name), {jp, code} = jpOf(d.name);
    const prev = ds[i - 1];
    // How we got here: a transit activity on arrival day (here), or on the previous stop's last day.
    let hop = null;
    if (prev) {
      const cand = all.filter(a => TRANSIT.has(a.type) && (
        (a.destId === d.id && a.date === d.arrive) || (a.destId === prev.id && a.date === depart(prev))
      )).sort(compareActs);
      const a = cand[0];
      hop = a ? {title: a.title, sub: a.mode === 'hour' ? durTxt(a.dur) : (a.place || ''), id: a.id} : {todo: true};
    }
    const mine = all.filter(a => a.destId === d.id && (a.mode !== 'none' || ui.showNA)).sort(compareActs);
    const sleeps = mine.filter(a => a.type === 'sleep');
    const items = mine.filter(a => a.type !== 'sleep' && !(TRANSIT.has(a.type) && hop && hop.id === a.id));
    const dates = d.nights ? `${ltr(`${dm(d.arrive)}–${dm(depart(d))}`)} · ${nightsTxt(d.nights)}` : `עצירה בדרך · ${ltr(dm(d.arrive))} · בלי לינה`;
    return {
      dest: d, color: d.color, small: d.nights === 0,
      badgeTop: code || '', badgeBig: pad2(i + 1),
      kicker: jp, title: main, sub: (sub ? esc(sub) + ' · ' : '') + dates,
      items: items.map(a => ({id: a.id, title: a.title, na: a.mode === 'none'})),
      foot: d.nights ? `לינה: ${sleeps.length ? sleeps.map(a => esc(a.title)).join(', ') : 'עוד לא נבחרה'}` : '',
      hop,
      open: `data-dest-tl="${d.id}"`,
    };
  });
}

function renderMetroTrip() {
  const st = tripStations();
  view.innerHTML = `<div class="metro-wrap">
    <div class="metro-head"><div><h2>קו המסע</h2><p class="hint">לחצו על תחנה כדי לראות את ציר הזמן של היעד. פרטי הנסיעה נלקחים מפעילויות מסוג רכבת / נסיעה / טיסה ביום המעבר.</p></div></div>
    ${metroHtml(st, 'trip')}</div>`;
  layoutMetro();
}

/* ---------- one destination: time slots ---------- */
function destSlots(d) {
  const mine = trip.activities.filter(a => a.destId === d.id && a.mode !== 'none' && a.date).sort(compareActs);
  const byDay = {};
  mine.forEach(a => (byDay[a.date] ||= []).push(a));
  const slots = [];
  Object.keys(byDay).sort().forEach(day => {
    const list = byDay[day].map(a => ({a, s: span(a)[0], e: span(a)[1]})).sort((x, y) => x.s - y.s || y.e - x.e);
    let cur = null;
    for (const it of list) {
      if (cur && it.s < cur.e) { cur.items.push(it); cur.e = Math.max(cur.e, it.e); }
      else { cur = {day, s: it.s, e: it.e, items: [it]}; slots.push(cur); }
    }
  });
  return slots;
}
function slotLabel(sl) {
  // A slot made of one day-part activity reads better by its name ("בוקר").
  if (sl.items.length === 1 && sl.items[0].a.mode === 'part') return PARTS[sl.items[0].a.part].label;
  if (sl.s === 6 && sl.e === 22) return 'יום שלם';
  return ltr(`${hm(sl.s)}–${hm(sl.e)}`);
}
function renderMetroDest(id) {
  const d = destById(id);
  if (!d) { ui.dest = null; saveUI(); renderMetroTrip(); return; }
  const {main, sub} = splitName(d.name), {jp} = jpOf(d.name);
  const days = allTripDays();
  const slots = destSlots(d);
  const st = slots.map((sl, i) => {
    const prev = slots[i - 1];
    const newDay = !prev || prev.day !== sl.day;
    return {
      dest: d, color: d.color, small: false,
      badgeTop: fmtDow(sl.day), badgeBig: dm(sl.day),
      kicker: newDay ? `יום ${days.indexOf(sl.day) + 1} בטיול` : '',
      title: slotLabel(sl),
      sub: sl.items.length > 1 ? `${sl.items.length} פעילויות` + (slotLabel(sl).includes('–') ? '' : ` · ${ltr(`${hm(sl.s)}–${hm(sl.e)}`)}`)
        : (sl.items[0].a.mode === 'part' ? ltr(`${hm(sl.s)}–${hm(sl.e)}`) : esc(typeLabel(sl.items[0].a.type))),
      items: sl.items.map(({a}) => ({id: a.id, title: a.title, time: sl.items.length > 1 ? (a.mode === 'part' ? PARTS[a.part].label : ltr(`${hm(span(a)[0])}–${hm(span(a)[1])}`)) : '', place: a.place})),
      hop: i && newDay ? {title: 'יום חדש', sub: fmtShort(sl.day), plain: true} : null,
      open: '',
    };
  });
  const ideas = trip.activities.filter(a => a.destId === d.id && a.mode === 'none').sort(compareActs);
  const ds = destsSorted(); const k = ds.findIndex(x => x.id === d.id);
  const nav = (x, dir) => x ? `<button class="btn" data-dest-tl="${x.id}">${dir === 'prev' ? ico('arrow', 'flip') : ''}${esc(splitName(x.name).main)}${dir === 'next' ? ico('arrow') : ''}</button>` : '';
  view.innerHTML = `<div class="metro-wrap" style="${cvars(d.color)}">
    <div class="metro-head dest">
      <button class="btn" data-dest-tl="" title="חזרה לכל המסלול">${ico('arrow', 'flip')}כל המסלול</button>
      <div class="mh-title"><span class="mh-jp">${esc(jp)}</span><h2>${esc(main)}${sub ? ` <small>${esc(sub)}</small>` : ''}</h2>
        <div class="hint">${ltr(`${dm(d.arrive)}–${dm(depart(d))}`)} · ${nightsTxt(d.nights)} · ${actsTxt(trip.activities.filter(a => a.destId === d.id).length)}</div></div>
      <span class="sp"></span>
      <button class="btn" data-act="edit-dest" data-dest="${d.id}">${ico('pencil')}עריכת יעד</button>
      <button class="btn primary" data-act="add-act" data-dest="${d.id}">${ico('plus')}פעילות</button>
    </div>
    ${st.length ? metroHtml(st, 'dest') : `<p class="hint metro-empty">עדיין אין פעילויות משובצות ביעד הזה.</p>`}
    ${ideas.length ? `<div class="tl-ideas metro-ideas" style="--c:${d.color}"><h4>לא משובצים (${ideas.length})</h4><div class="chips">${ideas.map(a => chipHtml(a)).join('')}
      <button type="button" class="chip add-chip" data-act="add-at" data-dest="${d.id}" data-mode="none">${ico('plus')}רעיון</button></div></div>` : ''}
    <div class="metro-nav">${nav(ds[k - 1], 'prev')}<span class="sp"></span>${nav(ds[k + 1], 'next')}</div>
  </div>`;
  layoutMetro();
}

/* ---------- shared markup + layout ---------- */
function metroHtml(st, kind) {
  metroStations = st;
  return `<div class="metro ${kind}" data-kind="${kind}">${st.map((s, i) => `
    <div class="m-stn ${s.small ? 'small' : ''}" style="${cvars(s.color)}" data-i="${i}">
      <div class="m-dot"></div>
      <button type="button" class="m-head" ${s.open || 'tabindex="-1"'}>
        <span class="m-badge"><small>${esc(s.badgeTop)}</small><b>${esc(s.badgeBig)}</b></span>
        ${s.kicker ? `<span class="m-kicker">${esc(s.kicker)}</span>` : '<span class="m-kicker"></span>'}
        <span class="m-title">${s.title.includes('<bdi') ? s.title : esc(s.title)}</span>
        <span class="m-sub">${s.sub}</span>
      </button>
      ${s.items.length || s.foot ? `<div class="m-card">
        ${s.items.length ? `<ul>${s.items.map(it => `<li data-open="${it.id}" tabindex="0" class="${it.na ? 'na' : ''}"><span>${esc(it.title)}${it.time ? ` <em>${it.time}</em>` : ''}</span></li>`).join('')}</ul>` : ''}
        ${s.foot ? `<div class="m-foot">${s.foot}</div>` : ''}
      </div>` : ''}
    </div>`).join('')}
    <svg class="m-svg" aria-hidden="true"></svg><div class="m-hops"></div>
  </div>`;
}

let metroStations = [];
function layoutMetro() {
  const box = $('.metro'); if (!box) return;
  const kind = box.dataset.kind;
  const els = [...box.querySelectorAll('.m-stn')];
  const st = metroStations;
  const SW = 186, GAP = 26, SIDE = 135;
  const W = box.clientWidth;
  const cols = Math.max(1, Math.min(3, Math.floor((W - 2 * SIDE + GAP) / (SW + GAP)))); // at most 3 stations, then a U-turn
  const vertical = cols === 1;
  box.classList.toggle('vertical', vertical);
  // Put stations into rows that snake: even rows start on the right, odd rows on the left.
  box.querySelectorAll('.m-row').forEach(r => r.replaceWith(...r.children));
  const svg = box.querySelector('.m-svg'), hops = box.querySelector('.m-hops');
  for (let i = 0; i < els.length; i += cols) {
    const row = document.createElement('div');
    row.className = 'm-row' + ((i / cols) % 2 ? ' rev' : '');
    row.style.setProperty('--cols', cols);
    els.slice(i, i + cols).forEach(e => row.append(e));
    box.insertBefore(row, svg);
  }
  requestAnimationFrame(() => drawMetroLine(box, els, vertical, st));
}

function drawMetroLine(box, els, vertical, st) {
  const svg = box.querySelector('.m-svg'), hops = box.querySelector('.m-hops');
  const R = box.getBoundingClientRect();
  svg.setAttribute('width', R.width); svg.setAttribute('height', box.scrollHeight);
  const pts = els.map(e => {
    const r = e.querySelector('.m-dot').getBoundingClientRect();
    return {x: r.left + r.width / 2 - R.left, y: r.top + r.height / 2 - R.top, c: e.style.getPropertyValue('--c').trim(), small: e.classList.contains('small'), row: e.parentElement};
  });
  let defs = '', paths = '', dots = '', labels = '';
  const midX = R.width / 2;
  pts.forEach((p, i) => {
    const q = pts[i + 1];
    if (q) {
      const gid = `mg${i}`;
      defs += `<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y === p.y ? p.y : q.y}"><stop offset="0" stop-color="${p.c}"/><stop offset="1" stop-color="${q.c}"/></linearGradient>`;
      let d, lx, ly, side = 0;
      if (vertical || p.row === q.row) {
        d = `M${p.x} ${p.y}L${q.x} ${q.y}`;
        lx = vertical ? q.x - 16 : (p.x + q.x) / 2; ly = vertical ? q.y - 44 : (p.y + q.y) / 2;
      } else {
        // U-turn on the side the row ends on
        side = p.x < midX ? -1 : 1;
        // Round U-turn: about a half circle, as wide as the free space beside the rows allows.
        const x0 = side < 0 ? Math.min(p.x, q.x) : Math.max(p.x, q.x);
        const room = (side < 0 ? x0 : R.width - x0) - 14;
        const bulge = Math.max(110, Math.min((q.y - p.y) / 2, room)), k = bulge * 4 / 3;
        d = `M${p.x} ${p.y}C${p.x + side * k} ${p.y} ${q.x + side * k} ${q.y} ${q.x} ${q.y}`;
        lx = x0 + side * (bulge - 12); ly = (p.y + q.y) / 2; // label sits just inside the curve
      }
      paths += `<path d="${d}" stroke="url(#${gid})" />`;
      const hop = st[i + 1]?.hop;
      if (hop) {
        const cls = side ? (side < 0 ? 'side l' : 'side r') : vertical ? 'vert' : '';
        labels += `<div class="m-hop ${cls} ${hop.todo ? 'todo' : ''}" style="left:${lx}px;top:${ly}px" ${hop.id ? `data-open="${hop.id}"` : ''}>
          ${hop.todo ? 'לעדכן' : `<b>${esc(hop.title)}</b>${hop.sub ? `<span>${esc(hop.sub)}</span>` : ''}`}</div>`;
      }
    }
    dots += `<circle cx="${p.x}" cy="${p.y}" r="${p.small ? 6 : 9}" fill="#fff" stroke="${p.small ? '#5b5b5b' : p.c}" stroke-width="${p.small ? 3.5 : 5}"/>`;
  });
  svg.innerHTML = `<defs>${defs}</defs><g fill="none" stroke-width="6" stroke-linecap="round">${paths}</g>${dots}`;
  hops.innerHTML = labels;
}
