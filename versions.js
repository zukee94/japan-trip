'use strict';
/* =====================================================================
   Shared versions layer for the trip planner.
   - Every saved version is an immutable row in Supabase (table "versions").
   - The page shows one version at a time: ?v=<id>, or the newest one.
   - Edits are kept as a draft in this browser (per version) until someone
     saves them as a NEW version. Nobody can overwrite anyone else's version.
   ===================================================================== */
window.VER = (() => {
  const CFG = window.TRIP_CONFIG || {};
  const LSV = 'tripplanner.v1.';
  const ls = {
    get: k => { try { return localStorage.getItem(LSV + k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(LSV + k, v); } catch {} },
    del: k => { try { localStorage.removeItem(LSV + k); } catch {} },
  };
  const q = s => document.querySelector(s);
  const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const when = iso => new Date(iso).toLocaleString('he-IL', {day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'});

  let list = [];          // version summaries, newest first
  let cur = null;         // the version this page shows
  let dirty = false;      // local edits not saved as a version yet
  let online = true;

  /* ---------- Supabase REST ---------- */
  async function api(path, opts = {}) {
    const r = await fetch(`${CFG.supabaseUrl}/rest/v1/${path}`, {
      ...opts,
      headers: {apikey: CFG.supabaseKey, Authorization: `Bearer ${CFG.supabaseKey}`, 'Content-Type': 'application/json', ...(opts.headers || {})},
    });
    if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
    return r.status === 204 ? null : r.json();
  }
  const fetchList = () => api('versions?select=id,created_at,title,author,note,parent_id&order=created_at.desc');
  const fetchOne = async id => (await api(`versions?select=*&id=eq.${encodeURIComponent(id)}`))[0];

  const clean = t => { const c = {...t}; delete c.sharedAt; delete c.sharedBy; return c; };
  const draftKey = id => 'draft.' + id;

  function setUrl(id) {
    const u = new URL(location.href); u.searchParams.set('v', id);
    history.replaceState(null, '', u);
  }
  const linkTo = id => { const u = new URL(location.href); u.search = ''; u.hash = ''; u.searchParams.set('v', id); return u.href; };

  /* ---------- boot: decide which trip to show ---------- */
  async function boot(fallback) {
    const want = new URLSearchParams(location.search).get('v');
    let row = null;
    try {
      list = await fetchList();
      const id = want && list.some(v => v.id === want) ? want : list[0]?.id;
      if (id) row = await fetchOne(id);
    } catch (e) {
      console.warn('versions offline', e); online = false;
    }
    if (row) {
      cur = {id: row.id, title: row.title, author: row.author, note: row.note, created_at: row.created_at};
      setUrl(row.id);
      ls.set('lastVersion', row.id);
      const base = {...clean(row.data), copyId: 'v-' + row.id, updatedAt: 0};
      const draft = ls.get(draftKey(row.id));
      if (draft) { try { dirty = true; return {...JSON.parse(draft), copyId: base.copyId}; } catch {} }
      return base;
    }
    // Offline or empty database: show the baked-in copy (and any local draft of it).
    const id = want || ls.get('lastVersion') || 'offline';
    cur = {id, title: fallback?.sharedBy || 'עותק מקומי', author: '', created_at: null, offline: true};
    const draft = ls.get(draftKey(id));
    if (draft) { try { dirty = true; return JSON.parse(draft); } catch {} }
    return fallback ? clean(fallback) : null;
  }

  function saveDraft(t) {
    if (!cur) return;
    ls.set(draftKey(cur.id), JSON.stringify(t));
    if (!dirty) { dirty = true; renderBar(); }
  }

  /* ---------- top-bar status + buttons ---------- */
  function tagHtml() {
    if (!cur) return '';
    const latest = !list.length || list[0].id === cur.id;
    const bits = [`גרסה: ${escH(cur.title)}`];
    if (cur.author) bits.push(escH(cur.author));
    if (cur.created_at) bits.push(escH(when(cur.created_at)));
    return `<span class="copy-tag ver-tag ${dirty ? 'dirty' : ''}" data-act="versions" title="כל הגרסאות">${bits.join(' · ')}${latest ? '' : ' · <b>לא האחרונה</b>'}${dirty ? ' · <b>שינויים שלא נשמרו</b>' : ''}${cur.offline ? ' · <b>לא מחובר</b>' : ''}</span>`;
  }
  function renderBar() {
    const sub = q('#tripSub'); if (!sub) return;
    sub.querySelector('.ver-tag')?.remove();
    sub.insertAdjacentHTML('afterbegin', tagHtml());
    const sv = q('#btnSaveVer'); if (sv) sv.classList.toggle('pulse', dirty);
  }

  /* ---------- versions dialog ---------- */
  function dialog() {
    let d = q('#dlgVer');
    if (d) return d;
    document.body.insertAdjacentHTML('beforeend', `
<dialog class="dlg" id="dlgVer">
  <form method="dialog" id="formVer" novalidate>
    <header class="dlg-h"><h3>גרסאות של התכנון</h3><button type="button" class="icon-btn" data-vclose aria-label="סגירה"><svg class="ic" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></button></header>
    <div class="dlg-b">
      <section class="ver-save" id="verSave"></section>
      <section><h4 class="ver-h">כל הגרסאות <span class="count" id="verCount"></span></h4><ol class="ver-list" id="verList"></ol></section>
    </div>
  </form>
</dialog>`);
    d = q('#dlgVer');
    d.addEventListener('click', onDlgClick);
    d.addEventListener('submit', e => e.preventDefault());
    return d;
  }

  function renderSaveBox() {
    const box = q('#verSave');
    const me = ls.get('myName') || '';
    box.innerHTML = `
      <h4 class="ver-h">שמירה כגרסה חדשה</h4>
      <p class="hint">השינויים שלך נשמרים כגרסה חדשה לצד הקיימות. אף גרסה לא נמחקת ולא נדרסת.${dirty ? '' : ' <b>אין עדיין שינויים מהגרסה הזאת.</b>'}</p>
      <div class="row2">
        <label class="fld"><span>שם הגרסה</span><input id="verTitle" maxlength="120" placeholder="לדוגמה: בלי פוקואוקה, יותר זמן בקיוטו"></label>
        <label class="fld"><span>השם שלך</span><input id="verAuthor" maxlength="60" value="${escH(me)}" placeholder="מי שומר"></label>
      </div>
      <label class="fld"><span>הערה <em>(לא חובה): מה שינית ולמה</em></span><textarea id="verNote" rows="2" maxlength="1000"></textarea></label>
      <p class="err" id="verErr"></p>
      <div class="ver-btns">
        <button type="button" class="btn primary" data-vsave>שמירת גרסה חדשה</button>
        ${dirty ? '<button type="button" class="btn danger" data-vdiscard>ביטול השינויים שלי</button>' : ''}
      </div>`;
  }

  function renderList() {
    q('#verCount').textContent = list.length;
    const byId = Object.fromEntries(list.map(v => [v.id, v]));
    q('#verList').innerHTML = list.length ? list.map((v, i) => {
      const isCur = cur && v.id === cur.id;
      const hasDraft = !!ls.get(draftKey(v.id));
      const parent = v.parent_id && byId[v.parent_id];
      return `<li class="ver-item ${isCur ? 'cur' : ''}">
        <div class="ver-main">
          <div class="ver-title">${escH(v.title)}
            ${i === 0 ? '<span class="ver-badge new">האחרונה</span>' : ''}
            ${isCur ? '<span class="ver-badge">מוצגת עכשיו</span>' : ''}
            ${hasDraft && !isCur ? '<span class="ver-badge draft">יש לך שינויים</span>' : ''}</div>
          <div class="ver-meta">${escH(v.author)} · ${escH(when(v.created_at))}${parent ? ` · מבוססת על "${escH(parent.title)}"` : ''}</div>
          ${v.note ? `<div class="ver-note">${escH(v.note)}</div>` : ''}
        </div>
        <div class="ver-acts">
          ${isCur ? '' : `<a class="btn" href="${escH(linkTo(v.id))}">פתיחה</a>`}
          <button type="button" class="icon-btn" data-vcopy="${v.id}" title="העתקת קישור לגרסה" aria-label="העתקת קישור"><svg class="ic" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg></button>
        </div>
      </li>`;
    }).join('') : `<li class="hint">${online ? 'עדיין אין גרסאות שמורות.' : 'אין חיבור למאגר הגרסאות כרגע.'}</li>`;
  }

  async function open(focusSave) {
    const d = dialog();
    renderSaveBox(); renderList();
    if (!d.open) d.showModal();
    if (focusSave) q('#verTitle').focus();
    try { list = await fetchList(); online = true; renderList(); renderBar(); } catch {}
  }

  async function onDlgClick(e) {
    const b = e.target.closest('button,a'); const d = q('#dlgVer');
    if (!b) return;
    if (b.hasAttribute('data-vclose')) { d.close(); return; }
    if (b.dataset.vcopy) {
      const url = linkTo(b.dataset.vcopy);
      try { await navigator.clipboard.writeText(url); window.toast?.('הקישור הועתק'); } catch { prompt('הקישור לגרסה:', url); }
      return;
    }
    if (b.hasAttribute('data-vdiscard')) {
      if (!confirm('למחוק את השינויים שלך ולחזור לגרסה השמורה?')) return;
      ls.del(draftKey(cur.id)); location.reload(); return;
    }
    if (b.hasAttribute('data-vsave')) {
      const title = q('#verTitle').value.trim(), author = q('#verAuthor').value.trim(), note = q('#verNote').value.trim();
      const err = q('#verErr');
      if (!title) { err.textContent = 'צריך לתת שם לגרסה'; q('#verTitle').focus(); return; }
      if (!author) { err.textContent = 'צריך לכתוב את השם שלך'; q('#verAuthor').focus(); return; }
      err.textContent = ''; b.disabled = true; b.textContent = 'שומר…';
      ls.set('myName', author);
      const data = clean({...window.getTrip(), name: window.getTrip().name});
      delete data.copyId;
      try {
        const [row] = await api('versions', {method: 'POST', headers: {Prefer: 'return=representation'},
          body: JSON.stringify({title, author, note, parent_id: cur && !cur.offline ? cur.id : null, data})});
        if (cur) ls.del(draftKey(cur.id));
        location.href = linkTo(row.id);
      } catch (ex) {
        console.error(ex);
        err.textContent = 'השמירה נכשלה. בדקו חיבור לאינטרנט ונסו שוב. השינויים שלכם עדיין שמורים בדפדפן הזה.';
        b.disabled = false; b.textContent = 'שמירת גרסה חדשה';
      }
    }
  }

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act="versions"],[data-act="save-version"]');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    q('#menu')?.removeAttribute('open');
    open(b.dataset.act === 'save-version');
  }, true);

  return {boot, saveDraft, tagHtml, renderBar, open, get current() { return cur; }, get dirty() { return dirty; }};
})();
