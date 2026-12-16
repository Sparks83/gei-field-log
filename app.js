// GEI Field Log - offline exploratory hole logging for Pebble Geo
'use strict';
const APP_VERSION = '1.0.0';

/* ---------- storage (IndexedDB) ---------- */
const DB = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('gei-fieldlog', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('projects', { keyPath: 'id' });
      d.createObjectStore('holes', { keyPath: 'id' }).createIndex('projectId', 'projectId');
      d.createObjectStore('photos', { keyPath: 'id' }).createIndex('holeId', 'holeId');
      d.createObjectStore('kv');
    };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (store, mode, fn) => {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode), s = t.objectStore(store);
      const out = fn(s);
      t.oncomplete = () => res(out && 'result' in out ? out.result : out);
      t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  };
  return {
    all: (store) => tx(store, 'readonly', s => s.getAll()),
    byIndex: (store, idx, key) => tx(store, 'readonly', s => s.index(idx).getAll(key)),
    get: (store, key) => tx(store, 'readonly', s => s.get(key)),
    put: (store, val, key) => tx(store, 'readwrite', s => key === undefined ? s.put(val) : s.put(val, key)),
    del: (store, key) => tx(store, 'readwrite', s => s.delete(key)),
  };
})();

/* ---------- helpers ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nowStamp = () => { const d = new Date(); return `${today()}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const numv = v => { if (v === '' || v == null) return null; const n = Number(String(v).trim()); return isFinite(n) ? n : null; };
const fmt = (v, dp = 2) => { const n = numv(v); return n == null ? '' : n.toFixed(dp); };
const round2 = n => Math.round(n * 100) / 100;
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), ms); }

/* ---------- state ---------- */
const S = { view: 'home', project: null, hole: null, holes: [], projects: [], tab: 'details', settings: null, confirm: null, builder: null, lastExport: null };
const DEFAULT_SETTINGS = {
  logger: '', contractor: 'GEI', plant: '', locaType: 'WLS - Dynamic (windowless) Sampler', hdphType: 'WS',
  remark: 'Logged in general accordance with BS5930:2015+A1:2020.', sampleType: 'D - Small Disturbed Sample',
};

let saveTimer = null;
function queueSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 350);
  $('#saved').textContent = 'Saving…';
}
async function saveNow() {
  clearTimeout(saveTimer);
  try {
    if (S.hole) { S.hole.updated = Date.now(); await DB.put('holes', S.hole); }
    if (S.project) { S.project.updated = Date.now(); await DB.put('projects', S.project); }
    if (S.settings) await DB.put('kv', S.settings, 'settings');
    $('#saved').textContent = 'Saved ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch (e) { $('#saved').textContent = 'NOT SAVED'; toast('Could not save: ' + e.message, 6000); }
}

/* ---------- navigation ---------- */
async function go(view, opts = {}) {
  await saveNow();
  S.view = view; S.confirm = null;
  if (view === 'home') { S.project = null; S.hole = null; S.projects = (await DB.all('projects')).sort((a, b) => (b.updated || 0) - (a.updated || 0)); }
  if (view === 'project') {
    if (opts.id) S.project = await DB.get('projects', opts.id);
    S.hole = null;
    S.holes = sortHoles(await DB.byIndex('holes', 'projectId', S.project.id));
  }
  if (view === 'hole') {
    S.hole = await DB.get('holes', opts.id); S.tab = opts.tab || S.tab || 'details';
    if (!S.project || S.project.id !== S.hole.projectId) S.project = await DB.get('projects', S.hole.projectId);
    S.holes = sortHoles(await DB.byIndex('holes', 'projectId', S.project.id));
  }
  try { localStorage.setItem('gei-last', JSON.stringify({ view, project: S.project?.id, hole: S.hole?.id, tab: S.tab })); } catch (e) {}
  render(); window.scrollTo(0, 0);
}
const sortHoles = hs => hs.sort((a, b) => String(a.LOCA_ID).localeCompare(String(b.LOCA_ID), undefined, { numeric: true }));

/* ---------- path binding ---------- */
function getRoot(k) { return k === 'h' ? S.hole : k === 'p' ? S.project : k === 's' ? S.settings : null; }
function setPath(path, value) {
  const [root, ...parts] = path.split('.');
  let o = getRoot(root);
  for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]];
  o[parts[parts.length - 1]] = value;
}
function getPath(path) {
  const [root, ...parts] = path.split('.');
  let o = getRoot(root); for (const p of parts) { if (o == null) return ''; o = o[p]; }
  return o ?? '';
}

/* ---------- field widgets ---------- */
const F = {
  text: (k, label, o = {}) => `<label class="f ${o.cls || ''}"><span>${label}</span><input data-k="${k}" value="${esc(getPath(k))}" ${o.list ? `list="${o.list}"` : ''} placeholder="${esc(o.ph || '')}" autocapitalize="${o.caps || 'sentences'}" autocomplete="off"></label>`,
  num: (k, label, o = {}) => `<label class="f ${o.cls || 'n'}"><span>${label}</span><input data-k="${k}" value="${esc(getPath(k))}" inputmode="decimal" placeholder="${esc(o.ph || '')}" autocomplete="off"></label>`,
  date: (k, label, o = {}) => `<label class="f ${o.cls || ''}"><span>${label}</span><input type="date" data-k="${k}" value="${esc(getPath(k))}"></label>`,
  dtime: (k, label, o = {}) => `<label class="f ${o.cls || ''}"><span>${label}</span><input type="datetime-local" data-k="${k}" value="${esc(getPath(k))}"></label>`,
  area: (k, label, o = {}) => `<label class="f wide"><span>${label}</span><textarea data-k="${k}" rows="${o.rows || 3}" placeholder="${esc(o.ph || '')}">${esc(getPath(k))}</textarea></label>`,
  sel: (k, label, opts, o = {}) => {
    const v = getPath(k);
    const has = opts.includes(v);
    return `<label class="f ${o.cls || ''}"><span>${label}</span><select data-k="${k}"><option value="">${o.blank || '–'}</option>${!has && v ? `<option selected>${esc(v)}</option>` : ''}${opts.map(x => `<option ${x === v ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>`;
  },
};
const delBtn = (action, arg) => {
  const armed = S.confirm === action + ':' + arg;
  return `<button class="del ${armed ? 'armed' : ''}" data-a="${action}" data-i="${arg}">${armed ? 'Tap again to delete' : 'Delete'}</button>`;
};

/* ---------- views ---------- */
function render() {
  const app = $('#app');
  const v = S.view;
  $('#title').textContent = v === 'home' ? 'GEI Field Log' : v === 'settings' ? 'Settings' : v === 'project' ? (S.project.PROJ_ID || 'Project') + ' ' + (S.project.PROJ_NAME || '') : `${S.hole.LOCA_ID || 'Hole'} · ${S.project.PROJ_ID || ''}`;
  $('#back').hidden = v === 'home';
  app.innerHTML = v === 'home' ? viewHome() : v === 'settings' ? viewSettings() : v === 'project' ? viewProject() : viewHole();
  renderDatalists();
  if (S.builder) renderBuilder(); else $('#sheet').hidden = true;
}

function viewHome() {
  return `<section class="card">
    <h2>Projects</h2>
    ${S.projects.length ? S.projects.map(p => `<button class="rowbtn" data-a="openProject" data-i="${p.id}"><b>${esc(p.PROJ_ID || '(no number)')}</b> ${esc(p.PROJ_NAME || '')}<small>${esc(p.PROJ_LOC || '')}</small></button>`).join('') : '<p class="muted">No projects yet. Start one for the job you are on.</p>'}
    <button class="big primary" data-a="newProject">+ New project</button>
  </section>
  <section class="card"><button class="big" data-a="settings">Settings and Pebble template</button>
  <p class="muted small">Data is stored on this iPad only, works with no signal and saves as you type. Export to the Pebble template at the end of each day and keep the file as your backup. Version ${APP_VERSION}.</p></section>`;
}

function viewSettings() {
  const s = 's';
  return `<section class="card"><h2>Defaults for new holes</h2><div class="grid">
    ${F.text(s + '.logger', 'Logged by (name)', { ph: 'e.g. M Pearson', caps: 'words' })}
    ${F.text(s + '.contractor', 'Contractor (PROJ_CONT)')}
    ${F.text(s + '.plant', 'Plant used', { ph: 'e.g. Premier Compact 110' })}
    ${F.sel(s + '.locaType', 'Hole type', LISTS.LOCA_TYPE, { cls: 'wide' })}
    ${F.sel(s + '.hdphType', 'Method code (HDPH)', LISTS.HDPH_TYPE)}
    ${F.sel(s + '.sampleType', 'Default sample type', LISTS.SAMP_TYPE)}
    ${F.area(s + '.remark', 'Default general remarks', { rows: 2 })}
  </div></section>
  <section class="card"><h2>Pebble Geo template</h2>
    <p id="tplInfo" class="muted">Checking…</p>
    <label class="big filebtn">Load blank Pebble template (.xlsx)<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-a="loadTemplate" hidden></label>
    <p class="muted small">Load a blank copy of the Pebble Geo data entry template once. Every export is written into a fresh copy of it, so the drop-down lists, protection and import settings stay exactly as Pebble expects. Load it again if Pebble issue a new template version.</p>
  </section>
  <section class="card"><h2>Storage</h2><p id="storeInfo" class="muted">Checking…</p>
    <label class="big filebtn">Restore a project from backup (.json)<input type="file" accept=".json,application/json" data-a="restore" hidden></label>
  </section>`;
}

function viewProject() {
  const p = 'p';
  const sel = S.project.exportSel || {};
  return `<section class="card"><h2>Project (PROJ)</h2><div class="grid">
    ${F.text(p + '.PROJ_ID', 'Job number', { caps: 'characters' })}
    ${F.text(p + '.PROJ_NAME', 'Project name', { cls: 'wide2' })}
    ${F.text(p + '.PROJ_LOC', 'Site location / postcode', { cls: 'wide2' })}
    ${F.text(p + '.PROJ_CLNT', 'Client')}
    ${F.text(p + '.PROJ_CONT', 'Contractor')}
    ${F.text(p + '.PROJ_ENG', 'Project engineer')}
    ${F.area(p + '.PROJ_MEMO', 'General comments', { rows: 2 })}
  </div></section>
  <section class="card"><h2>Exploratory holes</h2>
    ${S.holes.length ? S.holes.map(h => {
      const n = check(h).filter(x => x.lvl === 'err').length;
      return `<button class="rowbtn" data-a="openHole" data-i="${h.id}"><b>${esc(h.LOCA_ID)}</b> ${esc((h.LOCA_TYPE || '').split(' - ')[0])} to ${fmt(h.depth) || '?'} m<small>${esc(h.LOCA_STAR || '')} · ${(h.geol || []).length} strata · ${(h.samp || []).length} samples · ${(h.ispt || []).length} SPT${n ? ` · <em class="bad">${n} to check</em>` : ''}${h.exportedAt ? ' · exported' : ''}</small></button>`;
    }).join('') : '<p class="muted">No holes yet.</p>'}
    <button class="big primary" data-a="newHole">+ New hole${S.holes.length ? ' (' + esc(nextId()) + ')' : ''}</button>
  </section>
  <section class="card"><h2>Export to Pebble Geo</h2>
    ${S.holes.length ? `<div class="chips">${S.holes.map(h => `<label class="chip ${sel[h.id] === false ? '' : 'on'}"><input type="checkbox" data-a="toggleExport" data-i="${h.id}" ${sel[h.id] === false ? '' : 'checked'} hidden>${esc(h.LOCA_ID)}</label>`).join('')}</div>` : ''}
    <button class="big primary" data-a="exportXlsx" ${S.holes.length ? '' : 'disabled'}>Create Pebble Excel file</button>
    <div id="exportOut">${S.lastExport ? exportResult() : ''}</div>
    <div class="row2">
      <button class="big" data-a="exportPhotos" ${S.holes.length ? '' : 'disabled'}>Photos (.zip)</button>
      <button class="big" data-a="backup">Backup (.json)</button>
    </div>
    <p class="muted small">The Excel file is a filled copy of the Pebble template: open Pebble Geo on the office PC and import it as usual. Photos are named by hole for "Add/Manage Photos" in Pebble.</p>
  </section>
  <section class="card danger"><h2>Delete project</h2><p class="muted small">Deletes this project, its holes and photos from the iPad.</p>${delBtn('delProject', S.project.id)}</section>`;
}

const TABS = [['details', 'Details'], ['strata', 'Strata'], ['samples', 'Samples'], ['tests', 'In situ tests'], ['water', 'Water'], ['backfill', 'Backfill'], ['remarks', 'Remarks'], ['photos', 'Photos'], ['check', 'Check']];
function viewHole() {
  const h = S.hole;
  const errs = check(h).filter(x => x.lvl === 'err').length;
  const counts = { strata: (h.geol || []).length, samples: (h.samp || []).length, tests: (h.ispt || []).length + (h.ivan || []).length + (h.ipen || []).length, water: (h.wstg || []).length, photos: h.photoCount || 0, check: errs };
  return `<nav class="tabs">${TABS.map(([k, l]) => `<button class="${S.tab === k ? 'on' : ''}" data-a="tab" data-i="${k}">${l}${counts[k] ? `<i class="${k === 'check' ? 'bad' : ''}">${counts[k]}</i>` : ''}</button>`).join('')}</nav>
  <div class="hole-nav">${holeNav()}</div>
  ${({ details: tabDetails, strata: tabStrata, samples: tabSamples, tests: tabTests, water: tabWater, backfill: tabBackfill, remarks: tabRemarks, photos: tabPhotos, check: tabCheck })[S.tab]()}`;
}
function holeNav() {
  const i = S.holes.findIndex(x => x.id === S.hole.id);
  const prev = S.holes[i - 1], next = S.holes[i + 1];
  return `${prev ? `<button data-a="openHole" data-i="${prev.id}">‹ ${esc(prev.LOCA_ID)}</button>` : '<span></span>'}
    <span class="depth">Final depth <b>${fmt(S.hole.depth) || '–'}</b> m</span>
    ${next ? `<button data-a="openHole" data-i="${next.id}">${esc(next.LOCA_ID)} ›</button>` : `<button data-a="newHole">+ ${esc(nextId())}</button>`}`;
}

function tabDetails() {
  const h = 'h';
  const hd = S.hole.hdph || [];
  return `<section class="card"><h2>Location (LOCA)</h2><div class="grid">
    ${F.text(h + '.LOCA_ID', 'Hole ID', { caps: 'characters' })}
    ${F.sel(h + '.LOCA_TYPE', 'Hole type', LISTS.LOCA_TYPE, { cls: 'wide2' })}
    ${F.num(h + '.depth', 'Final depth (m)')}
    ${F.num(h + '.LOCA_GL', 'Ground level (m OD)')}
    ${F.date(h + '.LOCA_STAR', 'Start date')}
    ${F.date(h + '.LOCA_ENDD', 'End date')}
    ${F.num(h + '.LOCA_NATE', 'Easting')}
    ${F.num(h + '.LOCA_NATN', 'Northing')}
    <div class="f gps"><span>GPS</span><button class="big" data-a="gps">Get position</button></div>
    <p class="muted small f wide2" id="gpsInfo">${S.hole.gpsNote ? esc(S.hole.gpsNote) : 'Easting and northing are British National Grid (converted from GPS, about ±5 m).'}</p>
    ${F.area(h + '.LOCA_REM', 'General remarks (shown on the log)', { rows: 3 })}
    <div class="wide qrow"><button data-a="remAdd" data-i="No groundwater encountered.">+ No groundwater encountered</button><button data-a="remAdd" data-i="Co-ordinates estimated.">+ Co-ordinates estimated</button><button data-a="remAdd" data-i="Hole terminated due to refusal.">+ Terminated on refusal</button><button data-a="remAdd" data-i="Hole terminated at target depth.">+ Target depth</button></div>
  </div></section>
  <section class="card"><h2>Method, plant and logger (HDPH)</h2>
    ${hd.map((r, i) => `<div class="rowcard"><div class="grid">
      ${F.num(`${h}.hdph.${i}.top`, 'From (m)')}${F.num(`${h}.hdph.${i}.base`, 'To (m)', { ph: 'final depth' })}
      ${F.sel(`${h}.hdph.${i}.type`, 'Method', LISTS.HDPH_TYPE)}
      ${F.text(`${h}.hdph.${i}.exc`, 'Plant used', { cls: 'wide2', list: 'dl-plant' })}
      ${F.text(`${h}.hdph.${i}.log`, 'Logged by', { caps: 'words', list: 'dl-logger' })}
      ${F.sel(`${h}.hdph.${i}.stab`, 'Stability', ['Stable ', 'Unstable', 'Collapsing', 'Sides spalling'])}
      ${F.num(`${h}.hdph.${i}.diml`, 'Pit length (m)')}${F.num(`${h}.hdph.${i}.dimw`, 'Pit width (m)')}
    </div>${hd.length > 1 ? delBtn('delRow', 'hdph.' + i) : ''}</div>`).join('')}
    <button class="add" data-a="addRow" data-i="hdph">+ Add method section</button>
  </section>
  <section class="card danger"><h2>Delete hole</h2>${delBtn('delHole', S.hole.id)}</section>`;
}

function tabStrata() {
  const g = S.hole.geol || [];
  return `<section class="card"><h2>Strata (GEOL)</h2>
    ${g.map((r, i) => `<div class="rowcard"><div class="grid">
      ${F.num(`h.geol.${i}.top`, 'Top (m)')}${F.num(`h.geol.${i}.base`, 'Base (m)')}
      ${F.sel(`h.geol.${i}.leg`, 'Legend code', LISTS.GEOL_LEG, { cls: 'wide2' })}
      ${F.area(`h.geol.${i}.desc`, 'Description', { rows: 3 })}
      <div class="wide qrow"><button class="primary" data-a="build" data-i="${i}">Build description</button><button data-a="suggestLeg" data-i="${i}">Legend from description</button><button data-a="copyPrev" data-i="${i}" ${i ? '' : 'disabled'}>Copy stratum above</button></div>
      ${F.text(`h.geol.${i}.form`, 'Geological unit (e.g. Oadby Till Member)', { cls: 'wide2', list: 'dl-form' })}
      ${F.text(`h.geol.${i}.geol`, 'Geology code', { list: 'dl-geol' })}
    </div>${delBtn('delRow', 'geol.' + i)}</div>`).join('')}
    <button class="add" data-a="addRow" data-i="geol">+ Add stratum${g.length ? ' from ' + (fmt(g[g.length - 1].base) || '?') + ' m' : ' from 0.00 m'}</button>
  </section>
  <section class="card"><h2>Detail notes at depth (DETL)</h2><p class="muted small">Changes or features within a stratum, e.g. roots, a gravel band, a fuel smell.</p>
    ${(S.hole.detl || []).map((r, i) => `<div class="rowcard"><div class="grid">
      ${F.num(`h.detl.${i}.top`, 'From (m)')}${F.num(`h.detl.${i}.base`, 'To (m)', { ph: 'optional' })}
      ${F.text(`h.detl.${i}.desc`, 'Detail', { cls: 'wide2', list: 'dl-detl' })}
    </div>${delBtn('delRow', 'detl.' + i)}</div>`).join('')}
    <button class="add" data-a="addRow" data-i="detl">+ Add detail note</button>
  </section>`;
}

function tabSamples() {
  const s = S.hole.samp || [];
  const quick = ['D - Small Disturbed Sample', 'B - Bulk Disturbed Sample', 'ES - Environmental Sample', 'U100 - U100', 'W - Water Sample'];
  return `<section class="card"><h2>Samples (SAMP)</h2>
    ${s.map((r, i) => `<div class="rowcard"><div class="grid">
      ${F.text(`h.samp.${i}.ref`, 'Ref', { cls: 'n' })}
      ${F.sel(`h.samp.${i}.type`, 'Type', LISTS.SAMP_TYPE, { cls: 'wide2' })}
      ${F.num(`h.samp.${i}.top`, 'Top (m)')}${F.num(`h.samp.${i}.base`, 'Base (m)')}
      ${F.num(`h.samp.${i}.ublo`, 'Blows (U)')}${F.num(`h.samp.${i}.recv`, 'Recovery %')}
      ${F.text(`h.samp.${i}.sid`, 'Lab / unique ID', { caps: 'characters' })}
      ${F.dtime(`h.samp.${i}.dtim`, 'Date/time')}
    </div>${delBtn('delRow', 'samp.' + i)}</div>`).join('')}
    <div class="qrow">${quick.map(q => `<button class="add" data-a="addSample" data-i="${esc(q)}">+ ${esc(q.split(' - ')[0])}</button>`).join('')}<button class="add" data-a="addSample" data-i="">+ Other</button></div>
    <p class="muted small">New samples start 1.00 m below the last one with the same length. Edit the depths if not.</p>
  </section>`;
}

function sptN(r) {
  const inc = r.inc || [], pen = r.pen || [];
  let blows = 0, p = 0, any = false;
  for (let i = 2; i < 6; i++) { const b = numv(inc[i]); if (b == null) continue; any = true; blows += b; p += numv(pen[i]) ?? 0; }
  if (!any) return '';
  return p >= 300 ? `N = ${blows}` : `${blows} blows for ${p} mm`;
}
function tabTests() {
  const sp = S.hole.ispt || [];
  return `<section class="card"><h2>SPT (ISPT)</h2>
    ${sp.map((r, i) => `<div class="rowcard"><div class="grid">
      ${F.num(`h.ispt.${i}.top`, 'Depth (m)')}${F.sel(`h.ispt.${i}.type`, 'Type', ['S', 'C'])}
      ${F.num(`h.ispt.${i}.cas`, 'Casing (m)')}${F.text(`h.ispt.${i}.wat`, 'Water (m or Dry)', { cls: 'n', list: 'dl-dry' })}
      ${F.text(`h.ispt.${i}.ham`, 'Hammer no.', { caps: 'characters', list: 'dl-ham' })}${F.num(`h.ispt.${i}.erat`, 'Energy ratio %')}
    </div>
    <table class="spt"><colgroup><col class="c0">${'<col>'.repeat(6)}</colgroup><tr><th></th><th colspan="2">Seating</th><th colspan="4">Test</th></tr>
      <tr><th>Blows</th>${[0, 1, 2, 3, 4, 5].map(j => `<td><input data-k="h.ispt.${i}.inc.${j}" value="${esc((r.inc || [])[j] ?? '')}" inputmode="numeric" data-spt="${i}"></td>`).join('')}</tr>
      <tr><th>mm</th>${[0, 1, 2, 3, 4, 5].map(j => `<td><input data-k="h.ispt.${i}.pen.${j}" value="${esc((r.pen || [])[j] ?? '')}" inputmode="numeric" data-spt="${i}"></td>`).join('')}</tr>
    </table><p class="nval" id="spt${i}">${sptN(r)}</p>
    ${delBtn('delRow', 'ispt.' + i)}</div>`).join('')}
    <button class="add" data-a="addRow" data-i="ispt">+ Add SPT</button>
    <p class="muted small">Enter blows per 75 mm increment. For refusal, enter the blows and the actual penetration (e.g. 25 blows, 40 mm). Pebble works out N for the log.</p>
  </section>
  <section class="card"><h2>Hand shear vane (IVAN)</h2>
    ${(S.hole.ivan || []).map((r, i) => `<div class="rowcard"><div class="grid">
      ${F.num(`h.ivan.${i}.dpth`, 'Depth (m)')}${F.text(`h.ivan.${i}.tesn`, 'Test no.', { cls: 'n' })}
      ${F.text(`h.ivan.${i}.ivan`, 'Peak (kPa)', { cls: 'n', ph: 'e.g. 60 or >140' })}${F.num(`h.ivan.${i}.ivar`, 'Remoulded (kPa)')}
    </div>${delBtn('delRow', 'ivan.' + i)}</div>`).join('')}
    <button class="add" data-a="addRow" data-i="ivan">+ Add vane</button>
  </section>
  <section class="card"><h2>Pocket penetrometer (IPEN)</h2>
    ${(S.hole.ipen || []).map((r, i) => `<div class="rowcard"><div class="grid">
      ${F.num(`h.ipen.${i}.dpth`, 'Depth (m)')}${F.text(`h.ipen.${i}.tesn`, 'Test no.', { cls: 'n' })}${F.num(`h.ipen.${i}.ipen`, 'Result (kg/cm²)')}
    </div>${delBtn('delRow', 'ipen.' + i)}</div>`).join('')}
    <button class="add" data-a="addRow" data-i="ipen">+ Add penetrometer</button>
  </section>`;
}

function tabWater() {
  const w = S.hole.wstg || [];
  return `<section class="card"><h2>Water strikes (WSTG / WSTD)</h2>
    ${w.length ? '' : '<p class="muted">None recorded. If the hole stayed dry, add "No groundwater encountered" to the remarks on the Details tab.</p>'}
    ${w.map((r, i) => `<div class="rowcard"><div class="grid">
      ${F.num(`h.wstg.${i}.dpth`, 'Strike depth (m)')}${F.num(`h.wstg.${i}.cas`, 'Casing depth (m)')}${F.num(`h.wstg.${i}.seal`, 'Sealed at (m)')}
      ${F.dtime(`h.wstg.${i}.dtim`, 'Date/time')}
      ${F.text(`h.wstg.${i}.rem`, 'Remarks', { cls: 'wide2', list: 'dl-wrem' })}
    </div>
    <h3>Readings after strike</h3>
    ${(r.readings || []).map((x, j) => `<div class="grid sub">${F.num(`h.wstg.${i}.readings.${j}.nmin`, 'Minutes')}${F.num(`h.wstg.${i}.readings.${j}.post`, 'Water depth (m)')}${F.text(`h.wstg.${i}.readings.${j}.rem`, 'Remark')}<button class="del" data-a="delReading" data-i="${i}.${j}">✕</button></div>`).join('')}
    <div class="qrow"><button data-a="addReading" data-i="${i}">+ Reading</button><button data-a="addReadings" data-i="${i}">+ 5, 10, 15, 20 min</button></div>
    ${delBtn('delRow', 'wstg.' + i)}</div>`).join('')}
    <button class="add" data-a="addRow" data-i="wstg">+ Add water strike</button>
  </section>`;
}

function tabBackfill() {
  return `<section class="card"><h2>Backfill (BKFL)</h2>
    ${(S.hole.bkfl || []).map((r, i) => `<div class="rowcard"><div class="grid">
      ${F.num(`h.bkfl.${i}.top`, 'Top (m)')}${F.num(`h.bkfl.${i}.base`, 'Base (m)')}${F.sel(`h.bkfl.${i}.leg`, 'Material', LISTS.BKFL_LEG, { cls: 'wide2' })}
    </div>${delBtn('delRow', 'bkfl.' + i)}</div>`).join('')}
    <div class="qrow"><button class="add" data-a="arisings">+ Arisings to surface</button><button class="add" data-a="addRow" data-i="bkfl">+ Add backfill layer</button></div>
  </section>
  <section class="card"><h2>Installation pipe (PIPE)</h2>
    ${(S.hole.pipe || []).map((r, i) => `<div class="rowcard"><div class="grid">
      ${F.text(`h.pipe.${i}.ref`, 'Pipe ref', { cls: 'n' })}${F.num(`h.pipe.${i}.top`, 'Top (m)')}${F.num(`h.pipe.${i}.base`, 'Base (m)')}
      ${F.sel(`h.pipe.${i}.type`, 'Type', LISTS.PIPE_TYPE)}${F.num(`h.pipe.${i}.diam`, 'Diameter (mm)')}
    </div>${delBtn('delRow', 'pipe.' + i)}</div>`).join('')}
    <div class="qrow"><button class="add" data-a="addRow" data-i="pipe">+ Add pipe section</button><button class="add" data-a="standpipe">+ Standard standpipe</button></div>
  </section>`;
}

function tabRemarks() {
  return `<section class="card"><h2>Depth-related remarks (DREM)</h2><p class="muted small">Non-geological notes such as drilling progress, chiselling, obstructions, services or smells.</p>
    ${(S.hole.drem || []).map((r, i) => `<div class="rowcard"><div class="grid">
      ${F.num(`h.drem.${i}.top`, 'From (m)')}${F.num(`h.drem.${i}.base`, 'To (m)', { ph: 'optional' })}
      ${F.text(`h.drem.${i}.rem`, 'Remark', { cls: 'wide2', list: 'dl-drem' })}
    </div>${delBtn('delRow', 'drem.' + i)}</div>`).join('')}
    <button class="add" data-a="addRow" data-i="drem">+ Add remark</button>
  </section>`;
}

function tabPhotos() {
  return `<section class="card"><h2>Photos</h2>
    <div class="row2"><label class="big primary filebtn">Take photo<input type="file" accept="image/*" capture="environment" data-a="addPhoto" hidden></label>
    <label class="big filebtn">Choose from library<input type="file" accept="image/*" multiple data-a="addPhoto" hidden></label></div>
    <div id="photoGrid" class="photos"><p class="muted">Loading…</p></div>
    <p class="muted small">Photos are kept on the iPad and exported with "Photos (.zip)" on the project page, named by hole ID, ready for Add/Manage Photos in Pebble.</p>
  </section>`;
}
async function loadPhotos() {
  const grid = $('#photoGrid'); if (!grid) return;
  const ph = (await DB.byIndex('photos', 'holeId', S.hole.id)).sort((a, b) => a.created - b.created);
  grid.querySelectorAll('img').forEach(i => URL.revokeObjectURL(i.src));
  grid.innerHTML = ph.length ? ph.map((p, i) => `<figure><img src="${URL.createObjectURL(p.blob)}" alt="Photo ${i + 1}"><input data-photo="${p.id}" value="${esc(p.caption || '')}" placeholder="Caption / depth"><button class="del" data-a="delPhoto" data-i="${p.id}">${S.confirm === 'delPhoto:' + p.id ? 'Tap again' : 'Delete'}</button></figure>`).join('') : '<p class="muted">No photos yet.</p>';
  if (S.hole.photoCount !== ph.length) { S.hole.photoCount = ph.length; queueSave(); }
}

function tabCheck() {
  const list = check(S.hole);
  return `<section class="card"><h2>Check before leaving site</h2>
    ${list.length ? `<ul class="checks">${list.map(x => `<li class="${x.lvl}">${esc(x.msg)}</li>`).join('')}</ul>` : '<p class="ok">No problems found.</p>'}
  </section>`;
}

/* ---------- checks ---------- */
function check(h) {
  const out = [], err = m => out.push({ lvl: 'err', msg: m }), warn = m => out.push({ lvl: 'warn', msg: m });
  const D = numv(h.depth);
  if (!h.LOCA_ID) err('Hole ID is missing.');
  if (!h.LOCA_TYPE) err('Hole type is missing.');
  if (D == null) err('Final depth is missing.');
  if (!h.LOCA_STAR) warn('Start date is missing.');
  if (numv(h.LOCA_NATE) == null || numv(h.LOCA_NATN) == null) warn('No easting/northing.');
  const g = h.geol || [];
  if (!g.length) err('No strata logged.');
  g.forEach((r, i) => {
    const t = numv(r.top), b = numv(r.base), n = i + 1;
    if (t == null || b == null) err(`Stratum ${n}: top or base depth missing.`);
    else if (b <= t) err(`Stratum ${n}: base (${fmt(b)}) is not below top (${fmt(t)}).`);
    if (i === 0 && t != null && t !== 0) err('First stratum does not start at 0.00 m.');
    if (i > 0) { const pb = numv(g[i - 1].base); if (pb != null && t != null && Math.abs(pb - t) > 0.001) err(`Gap or overlap between stratum ${i} (base ${fmt(pb)}) and stratum ${n} (top ${fmt(t)}).`); }
    if (!r.desc) err(`Stratum ${n}: no description.`);
    if (!r.leg) warn(`Stratum ${n}: no legend code (the log column will be blank).`);
  });
  if (g.length && D != null) { const lb = numv(g[g.length - 1].base); if (lb != null && Math.abs(lb - D) > 0.001) err(`Last stratum base (${fmt(lb)}) does not match final depth (${fmt(D)}).`); }
  (h.samp || []).forEach((r, i) => {
    const t = numv(r.top), b = numv(r.base);
    if (!r.type) err(`Sample ${r.ref || i + 1}: no sample type.`);
    if (t == null) err(`Sample ${r.ref || i + 1}: no top depth.`);
    if (t != null && b != null && b < t) err(`Sample ${r.ref || i + 1}: base (${fmt(b)}) is above top (${fmt(t)}).`);
    if (D != null && t != null && t > D) err(`Sample ${r.ref || i + 1} at ${fmt(t)} m is below the final depth.`);
  });
  const refs = (h.samp || []).map(r => (r.type || '').split(' - ')[0] + '|' + r.ref).filter(x => !x.endsWith('|'));
  refs.forEach((x, i) => { if (refs.indexOf(x) !== i) warn(`Duplicate sample reference ${x.replace('|', ' ')}.`); });
  (h.ispt || []).forEach((r, i) => {
    const t = numv(r.top);
    if (t == null) err(`SPT ${i + 1}: no depth.`);
    if (D != null && t != null && t > D) err(`SPT at ${fmt(t)} m is below the final depth.`);
    if (!(r.inc || []).some(v => v !== '' && v != null)) warn(`SPT at ${fmt(t) || '?'} m: no blows entered.`);
  });
  (h.wstg || []).forEach((r, i) => { if (numv(r.dpth) == null) err(`Water strike ${i + 1}: no depth.`); });
  const bk = (h.bkfl || []);
  if (D != null && !bk.length) warn('No backfill recorded.');
  (h.hdph || []).forEach((r, i) => { if (!r.log) warn('Logger name is missing (Details tab).'); if (!r.type) warn('Method code is missing (Details tab).'); });
  return out;
}

/* ---------- datalists (remembered entries) ---------- */
function renderDatalists() {
  const hs = S.holes || [];
  const uniq = arr => [...new Set(arr.filter(Boolean).map(s => String(s).trim()))].slice(0, 60);
  const from = (key, f) => uniq(hs.flatMap(h => (h[key] || []).map(f)));
  const lists = {
    'dl-form': from('geol', r => r.form), 'dl-geol': from('geol', r => r.geol),
    'dl-plant': uniq([S.settings.plant, ...from('hdph', r => r.exc)]), 'dl-logger': uniq([S.settings.logger, ...from('hdph', r => r.log)]),
    'dl-detl': uniq([...from('detl', r => r.desc), 'Roots to 1mm diameter.', 'Rootlets.', 'Live roots to 5mm diameter.', 'Dead roots.', 'Hydrocarbon odour.', 'Becoming sandy.', 'Becoming gravelly.', 'Gravel band.']),
    'dl-drem': uniq([...from('drem', r => r.rem), 'Hand dug inspection pit.', 'Chiselling.', 'Obstruction encountered.', 'Refusal.', 'Strong hydrocarbon odour.', 'Hole collapsed.', 'Services encountered.']),
    'dl-wrem': ['Seepage', 'Slow inflow', 'Moderate inflow', 'Fast inflow', 'Water rose', 'No rise in water level'],
    'dl-dry': ['Dry'], 'dl-ham': from('ispt', r => r.ham),
  };
  $('#datalists').innerHTML = Object.entries(lists).map(([id, v]) => `<datalist id="${id}">${v.map(x => `<option value="${esc(x)}">`).join('')}</datalist>`).join('');
}

/* ---------- BS 5930 description builder ---------- */
const BLD = {
  principal: ['CLAY', 'SILT', 'SAND', 'GRAVEL', 'PEAT', 'TOPSOIL', 'MADE GROUND', 'COBBLES', 'BOULDERS', 'CHALK', 'MUDSTONE', 'SILTSTONE', 'SANDSTONE', 'LIMESTONE'],
  consistency: ['very soft', 'soft', 'soft to firm', 'firm', 'firm to stiff', 'stiff', 'very stiff', 'hard'],
  density: ['very loose', 'loose', 'medium dense', 'dense', 'very dense'],
  shade: ['light', 'mid', 'dark'],
  tint: ['greyish', 'brownish', 'orangish', 'yellowish', 'reddish', 'bluish', 'greenish', 'blackish'],
  colour: ['brown', 'grey', 'orange', 'yellow', 'red', 'blue', 'green', 'black', 'white', 'cream'],
  mottle: ['mottled', 'brown mottled', 'grey mottled', 'orange mottled', 'black mottled'],
  secondary: ['slightly sandy', 'sandy', 'very sandy', 'slightly gravelly', 'gravelly', 'very gravelly', 'slightly silty', 'silty', 'very silty', 'slightly clayey', 'clayey', 'very clayey', 'slightly cobbly', 'cobbly', 'slightly organic', 'organic'],
  gAng: ['angular', 'subangular', 'subrounded', 'rounded', 'angular to subangular', 'subangular to subrounded', 'subangular to rounded', 'angular to rounded'],
  gSize: ['fine', 'medium', 'coarse', 'fine to medium', 'medium to coarse', 'fine to coarse'],
  gLith: ['flint', 'chalk', 'quartz', 'quartzite', 'sandstone', 'mudstone', 'siltstone', 'limestone', 'ironstone', 'brick', 'concrete', 'tarmac', 'clinker', 'ash', 'slag', 'glass', 'pottery', 'plastic', 'metal', 'wood'],
  freq: ['rare', 'occasional', 'frequent', 'abundant'],
  incl: ['rootlets', 'roots', 'organic matter', 'shell fragments', 'brick fragments', 'concrete fragments', 'ash', 'clinker', 'pockets of sand', 'pockets of clay', 'selenite crystals', 'chalk fragments', 'flint cobbles', 'black staining'],
  struct: ['fissured', 'closely fissured', 'thinly laminated', 'laminated', 'thinly bedded', 'bedded', 'with sand partings', 'desiccated'],
};
const MULTI = new Set(['secondary', 'gLith', 'struct']);
function bldDefault() { return { principal: '', consistency: '', density: '', shade: '', tint: '', colour: '', mottle: '', secondary: [], gAng: '', gSize: '', gLith: [], freq: '', incl: [], inclList: [], struct: [], extra: '' }; }
function bldText(b) {
  const fine = ['CLAY', 'SILT', 'PEAT'].includes(b.principal);
  const coarse = ['SAND', 'GRAVEL', 'COBBLES', 'BOULDERS'].includes(b.principal);
  const parts = [];
  if (b.principal === 'TOPSOIL' || b.principal === 'MADE GROUND') {
    if (b.consistency || b.density) parts.push(b.consistency || b.density);
  } else if (fine) parts.push(b.consistency); else if (coarse) parts.push(b.density); else parts.push(b.consistency || b.density);
  if (b.struct.length && fine) parts.push(b.struct.filter(s => !s.startsWith('with')).join(' '));
  parts.push(b.mottle && !b.mottle.includes(' ') ? b.mottle : '');
  parts.push(b.shade, b.tint, b.colour);
  if (b.mottle && b.mottle.includes(' ')) parts.push(b.mottle.replace(' mottled', '') + ' mottled');
  parts.push(...b.secondary);
  parts.push(b.principal);
  let s = parts.filter(Boolean).join(' ');
  const withs = [...b.struct.filter(x => x.startsWith('with')), ...b.inclList];
  if (withs.length) {
    const w = withs.map(x => x.replace(/^with /, ''));
    s += ' with ' + (w.length > 1 ? w.slice(0, -1).join(', ') + ' and ' + w[w.length - 1] : w[0]);
  }
  s = s.charAt(0).toUpperCase() + s.slice(1);
  if (s && !s.endsWith('.')) s += '.';
  const hasGravel = b.principal === 'GRAVEL' || b.secondary.some(x => x.includes('gravelly')) || b.principal === 'MADE GROUND' || b.principal === 'TOPSOIL';
  if ((b.gAng || b.gSize || b.gLith.length) && hasGravel) {
    const lith = b.gLith.length > 1 ? b.gLith.slice(0, -1).join(', ') + ' and ' + b.gLith[b.gLith.length - 1] : b.gLith.join('');
    s += ' Gravel is ' + [b.gAng, b.gSize, lith].filter(Boolean).join(' ') + '.';
  }
  if (b.extra) s += ' ' + b.extra.trim().replace(/^./, c => c.toUpperCase()).replace(/([^.])$/, '$1.');
  return s.replace(/\s+/g, ' ').trim();
}
function legendFor(principal, secondaries, desc) {
  let p = principal, sec = secondaries || [];
  if (!p && desc) {
    const m = /\b(MADE GROUND|TOPSOIL|CLAY|SILT|SAND|GRAVEL|PEAT|COBBLES|BOULDERS|CHALK|MUDSTONE|SILTSTONE|SANDSTONE|LIMESTONE)\b/.exec(desc);
    if (!m) return '';
    p = m[1];
    const before = desc.slice(0, m.index).toLowerCase();
    sec = (before.match(/\b(?:very |slightly )?(sandy|gravelly|silty|clayey|cobbly|bouldery|organic)\b/g) || []);
  }
  const words = new Set(sec.filter(x => !x.startsWith('slightly')).map(x => x.replace('very ', '')));
  const want = [...words, p.toLowerCase()].sort().join(' ');
  for (const opt of LISTS.GEOL_LEG) {
    const name = opt.split(' - ').slice(1).join(' - ').toLowerCase();
    if (name.split(/\s+/).sort().join(' ') === want) return opt;
  }
  for (const opt of LISTS.GEOL_LEG) if (opt.split(' - ').slice(1).join(' - ').toLowerCase() === p.toLowerCase()) return opt;
  return '';
}
function renderBuilder() {
  const b = S.builder.b, sh = $('#sheet');
  sh.hidden = false;
  const fine = ['CLAY', 'SILT', 'PEAT'].includes(b.principal), coarse = ['SAND', 'GRAVEL', 'COBBLES', 'BOULDERS'].includes(b.principal);
  const grp = (key, label, show = true) => show ? `<div class="bgrp"><h4>${label}</h4><div class="chips">${BLD[key].map(o => {
    const on = MULTI.has(key) ? b[key].includes(o) : b[key] === o;
    return `<button class="chip ${on ? 'on' : ''}" data-a="bpick" data-k="${key}" data-i="${esc(o)}">${esc(o)}</button>`;
  }).join('')}</div></div>` : '';
  sh.innerHTML = `<div class="sheet-in">
    <div class="sheet-head"><b>Build description · stratum ${S.builder.i + 1}</b><button data-a="bclose">Cancel</button></div>
    <p class="preview">${esc(bldText(b)) || '<span class="muted">Pick terms below…</span>'}</p>
    <p class="muted small">Legend: ${esc(legendFor(b.principal, b.secondary) || '–')}</p>
    ${grp('principal', 'Principal soil / rock')}
    ${grp('consistency', 'Consistency', !coarse)}
    ${grp('density', 'Relative density', !fine)}
    ${grp('shade', 'Shade')}${grp('tint', 'Secondary colour')}${grp('colour', 'Main colour')}${grp('mottle', 'Mottling')}
    ${grp('secondary', 'Secondary constituents (tap several)')}
    ${grp('gAng', 'Gravel shape')}${grp('gSize', 'Gravel size')}${grp('gLith', 'Gravel lithology (tap several)')}
    <div class="bgrp"><h4>Inclusions: pick frequency then item</h4><div class="chips">${BLD.freq.map(o => `<button class="chip ${b.freq === o ? 'on' : ''}" data-a="bpick" data-k="freq" data-i="${o}">${o}</button>`).join('')}</div>
      <div class="chips">${BLD.incl.map(o => `<button class="chip" data-a="bincl" data-i="${esc(o)}">${esc(o)}</button>`).join('')}</div>
      ${b.inclList.length ? `<div class="chips">${b.inclList.map((o, j) => `<button class="chip on" data-a="bincldel" data-i="${j}">${esc(o)} ✕</button>`).join('')}</div>` : ''}</div>
    ${grp('struct', 'Structure (tap several)')}
    <div class="bgrp"><h4>Anything else (free text)</h4><input id="bextra" value="${esc(b.extra)}" placeholder="e.g. Sand is fine to medium."></div>
    <div class="row2 sticky-foot"><button class="big" data-a="bclear">Clear</button><button class="big primary" data-a="bapply">Use this description</button></div>
  </div>`;
}

/* ---------- actions ---------- */
function nextId() {
  const last = S.holes[S.holes.length - 1];
  if (!last) return 'BH1';
  const m = /^(.*?)(\d+)([A-Za-z]?)$/.exec(last.LOCA_ID || '');
  if (!m) return (last.LOCA_ID || 'BH') + '2';
  const n = String(+m[2] + 1).padStart(m[2].length, '0');
  let id = m[1] + n; while (S.holes.some(h => h.LOCA_ID === id)) id = m[1] + String(+id.replace(/\D/g, '') + 1).padStart(m[2].length, '0');
  return id;
}
function newRow(kind) {
  const h = S.hole, last = (h[kind] || [])[(h[kind] || []).length - 1];
  const D = h.depth;
  switch (kind) {
    case 'geol': return { top: last ? last.base : '0', base: '', desc: '', leg: '', form: last ? last.form : '', geol: '' };
    case 'detl': return { top: '', base: '', desc: '' };
    case 'hdph': return { top: last ? last.base : '0', base: '', type: S.settings.hdphType, exc: S.settings.plant, log: S.settings.logger, stab: '', diml: '', dimw: '' };
    case 'ispt': return { top: last && numv(last.top) != null ? fmt(numv(last.top) + 1) : '1.00', type: 'S', cas: '', wat: last ? last.wat : '', ham: last ? last.ham : '', erat: last ? last.erat : '', inc: ['', '', '', '', '', ''], pen: ['75', '75', '75', '75', '75', '75'] };
    case 'ivan': return { dpth: last ? last.dpth : '', tesn: last ? String((+last.tesn || 0) + 1) : '1', ivan: '', ivar: '' };
    case 'ipen': return { dpth: last ? last.dpth : '', tesn: last ? String((+last.tesn || 0) + 1) : '1', ipen: '' };
    case 'wstg': return { dpth: '', cas: '', seal: '', dtim: nowStamp(), rem: '', readings: [] };
    case 'bkfl': return { top: last ? last.base : '0', base: D || '', leg: '' };
    case 'pipe': return { ref: last ? last.ref : '1', top: last ? last.base : '0', base: '', type: '', diam: last ? last.diam : '50' };
    case 'drem': return { top: '', base: '', rem: '' };
  }
}
async function newHole(id) {
  const prev = S.holes[S.holes.length - 1];
  const s = S.settings;
  const h = {
    id: uid(), projectId: S.project.id, created: Date.now(), LOCA_ID: id || nextId(),
    LOCA_TYPE: prev?.LOCA_TYPE || s.locaType, LOCA_STAR: today(), LOCA_ENDD: today(), LOCA_GL: '', LOCA_NATE: '', LOCA_NATN: '',
    LOCA_REM: prev?.LOCA_REM || s.remark, depth: '',
    hdph: [{ top: '0', base: '', type: prev?.hdph?.[0]?.type || s.hdphType, exc: prev?.hdph?.[0]?.exc || s.plant, log: prev?.hdph?.[0]?.log || s.logger, stab: prev?.hdph?.[0]?.stab || '', diml: '', dimw: '' }],
    geol: [], detl: [], samp: [], ispt: [], ivan: [], ipen: [], wstg: [], bkfl: [], pipe: [], drem: [],
  };
  await DB.put('holes', h);
  go('hole', { id: h.id, tab: 'details' });
}

const actions = {
  async openProject(id) { go('project', { id }); },
  async openHole(id) { go('hole', { id }); },
  settings() { go('settings'); },
  async newProject() {
    const p = { id: uid(), created: Date.now(), PROJ_ID: '', PROJ_NAME: '', PROJ_LOC: '', PROJ_CLNT: '', PROJ_CONT: S.settings.contractor, PROJ_ENG: '', PROJ_MEMO: '' };
    await DB.put('projects', p); S.project = p; go('project', { id: p.id });
  },
  newHole() { newHole(); },
  tab(k) { saveNow(); S.tab = k; S.confirm = null; try { localStorage.setItem('gei-last', JSON.stringify({ view: 'hole', project: S.project.id, hole: S.hole.id, tab: k })); } catch (e) {} render(); window.scrollTo(0, 0); if (k === 'photos') loadPhotos(); },
  addRow(kind) {
    S.hole[kind] = S.hole[kind] || [];
    S.hole[kind].push(newRow(kind)); queueSave(); render();
    const cards = document.querySelectorAll('.rowcard'); const lastCard = [...cards].filter(c => c.querySelector(`[data-k^="h.${kind}."]`)).pop();
    if (lastCard) { lastCard.scrollIntoView({ block: 'center' }); const inp = [...lastCard.querySelectorAll('input')].find(i => !i.value); inp && inp.focus({ preventScroll: true }); }
  },
  delRow(arg) {
    const key = 'delRow:' + arg;
    if (S.confirm !== key) { S.confirm = key; render(); return; }
    const [kind, i] = arg.split('.'); S.hole[kind].splice(+i, 1); S.confirm = null; queueSave(); render();
  },
  copyPrev(i) { const g = S.hole.geol; const p = g[i - 1]; Object.assign(g[i], { desc: p.desc, leg: p.leg, form: p.form, geol: p.geol, bld: p.bld ? JSON.parse(JSON.stringify(p.bld)) : undefined }); queueSave(); render(); },
  suggestLeg(i) { const r = S.hole.geol[+i]; const l = legendFor(r.bld?.principal, r.bld?.secondary, r.desc); if (l) { r.leg = l; queueSave(); render(); toast('Legend: ' + l); } else toast('No matching legend code. Pick one from the list.'); },
  addSample(type) {
    const s = S.hole.samp = S.hole.samp || [];
    const sameType = s.filter(x => x.type === (type || S.settings.sampleType));
    const last = s[s.length - 1];
    let top = '0.00', base = '';
    if (last && numv(last.top) != null) {
      const len = numv(last.base) != null ? numv(last.base) - numv(last.top) : null;
      top = fmt(numv(last.top) + 1); base = len != null ? fmt(numv(top) + len) : '';
    }
    s.push({ ref: String(sameType.length + 1), type: type || S.settings.sampleType, top, base, sid: '', ublo: '', recv: '', dtim: '' });
    queueSave(); render();
    const last2 = [...document.querySelectorAll('.rowcard')].pop(); last2 && last2.scrollIntoView({ block: 'center' });
  },
  addReading(i) { const w = S.hole.wstg[+i]; w.readings.push({ nmin: '', post: '', rem: '' }); queueSave(); render(); },
  addReadings(i) { const w = S.hole.wstg[+i]; [5, 10, 15, 20].forEach(n => w.readings.push({ nmin: String(n), post: '', rem: '' })); queueSave(); render(); },
  delReading(arg) { const [i, j] = arg.split('.'); S.hole.wstg[+i].readings.splice(+j, 1); queueSave(); render(); },
  arisings() { (S.hole.bkfl = S.hole.bkfl || []).push({ top: '0', base: S.hole.depth || '', leg: '905 - Arisings' }); queueSave(); render(); },
  standpipe() {
    const D = numv(S.hole.depth);
    const p = S.hole.pipe = S.hole.pipe || [];
    p.push({ ref: '1', top: '0', base: '1.00', type: 'PLAIN', diam: '50' }, { ref: '1', top: '1.00', base: D != null ? fmt(D) : '', type: 'SLOTTED', diam: '50' });
    queueSave(); render(); toast('Added plain 0-1 m and slotted below. Edit depths to suit.');
  },
  remAdd(t) { const r = S.hole.LOCA_REM || ''; if (!r.includes(t)) S.hole.LOCA_REM = (r ? r.trim() + ' ' : '') + t; queueSave(); render(); },
  async delHole(id) {
    if (S.confirm !== 'delHole:' + id) { S.confirm = 'delHole:' + id; render(); return; }
    for (const p of await DB.byIndex('photos', 'holeId', id)) await DB.del('photos', p.id);
    await DB.del('holes', id); S.hole = null; go('project');
  },
  async delProject(id) {
    if (S.confirm !== 'delProject:' + id) { S.confirm = 'delProject:' + id; render(); return; }
    for (const h of S.holes) { for (const p of await DB.byIndex('photos', 'holeId', h.id)) await DB.del('photos', p.id); await DB.del('holes', h.id); }
    await DB.del('projects', id); S.project = null; go('home');
  },
  async delPhoto(id) {
    if (S.confirm !== 'delPhoto:' + id) { S.confirm = 'delPhoto:' + id; loadPhotos(); return; }
    await DB.del('photos', id); S.confirm = null; loadPhotos();
  },
  gps() {
    if (!navigator.geolocation) { toast('Location is not available on this device.'); return; }
    const info = $('#gpsInfo'); let best = null, n = 0;
    info.textContent = 'Getting a fix… hold still (up to 20 s).';
    const finish = () => {
      navigator.geolocation.clearWatch(wid); clearTimeout(tm);
      if (!best) { info.textContent = 'No position. Check Location Services is on for Safari/this app. A Wi-Fi-only iPad needs Wi-Fi nearby to locate itself; otherwise enter the grid reference by hand.'; return; }
      const { latitude, longitude, accuracy } = best.coords; const { E, N } = wgs84ToBNG(latitude, longitude);
      S.hole.LOCA_NATE = String(Math.round(E)); S.hole.LOCA_NATN = String(Math.round(N));
      S.hole.gpsNote = `GPS fix ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}: ±${Math.round(accuracy)} m (${latitude.toFixed(6)}, ${longitude.toFixed(6)}).`;
      queueSave(); render(); toast(`E ${S.hole.LOCA_NATE}  N ${S.hole.LOCA_NATN}  ±${Math.round(accuracy)} m`);
    };
    const wid = navigator.geolocation.watchPosition(p => {
      n++; if (!best || p.coords.accuracy < best.coords.accuracy) best = p;
      info.textContent = `Fix ${n}: ±${Math.round(best.coords.accuracy)} m…`;
      if (best.coords.accuracy <= 5 && n >= 3) finish();
    }, e => { info.textContent = 'Location error: ' + e.message; }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
    const tm = setTimeout(finish, 20000);
  },
  build(i) {
    const r = S.hole.geol[+i];
    S.builder = { i: +i, b: Object.assign(bldDefault(), r.bld ? JSON.parse(JSON.stringify(r.bld)) : {}) };
    renderBuilder();
  },
  bpick(o, el) {
    const k = el.dataset.k, b = S.builder.b;
    if (MULTI.has(k)) {
      const arr = b[k]; const ix = arr.indexOf(o);
      if (ix >= 0) arr.splice(ix, 1);
      else {
        if (k === 'secondary') { const base = o.replace(/^(slightly|very) /, ''); for (let j = arr.length - 1; j >= 0; j--) if (arr[j].replace(/^(slightly|very) /, '') === base) arr.splice(j, 1); }
        arr.push(o);
      }
    } else b[k] = b[k] === o ? '' : o;
    keepScroll(renderBuilder);
  },
  bincl(o) { const b = S.builder.b; b.inclList.push((b.freq ? b.freq + ' ' : '') + o); keepScroll(renderBuilder); },
  bincldel(j) { S.builder.b.inclList.splice(+j, 1); keepScroll(renderBuilder); },
  bclear() { S.builder.b = bldDefault(); keepScroll(renderBuilder); },
  bclose() { S.builder = null; $('#sheet').hidden = true; },
  bapply() {
    const b = S.builder.b; b.extra = $('#bextra').value;
    const r = S.hole.geol[S.builder.i];
    r.desc = bldText(b); r.bld = b;
    const l = legendFor(b.principal, b.secondary); if (l) r.leg = l;
    S.builder = null; queueSave(); render();
  },
  toggleExport(id, el) { S.project.exportSel = S.project.exportSel || {}; S.project.exportSel[id] = el.checked; queueSave(); el.parentElement.classList.toggle('on', el.checked); },
  async exportXlsx() {
    await saveNow();
    const tpl = await DB.get('kv', 'template');
    if (!tpl) { toast('Load the blank Pebble template first (Settings).', 5000); go('settings'); return; }
    const sel = S.project.exportSel || {};
    const holes = S.holes.filter(h => sel[h.id] !== false);
    if (!holes.length) { toast('No holes selected.'); return; }
    const out = $('#exportOut'); out.innerHTML = '<p class="muted">Writing the Pebble file…</p>';
    try {
      const { blob, report } = await fillTemplate(tpl.blob, S.project, holes);
      const name = `${(S.project.PROJ_ID || 'Project').replace(/[\\/:*?"<>|]/g, '-')} Pebble import ${today()}.xlsx`;
      S.lastExport = { blob, name, report, n: holes.length, errs: holes.reduce((a, h) => a + check(h).filter(x => x.lvl === 'err').length, 0) };
      for (const h of holes) { h.exportedAt = Date.now(); await DB.put('holes', h); }
      out.innerHTML = exportResult();
    } catch (e) { out.innerHTML = `<p class="bad">Export failed: ${esc(e.message)}</p>`; }
  },
  shareExport() { const x = S.lastExport; if (x) deliver(x.blob, x.name); },
  async exportPhotos() {
    const zip = new JSZip(); let n = 0;
    const sel = S.project.exportSel || {};
    for (const h of S.holes.filter(h => sel[h.id] !== false)) {
      const ph = (await DB.byIndex('photos', 'holeId', h.id)).sort((a, b) => a.created - b.created);
      ph.forEach((p, i) => {
        const cap = (p.caption || '').replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 40);
        zip.file(`${h.LOCA_ID}/${h.LOCA_ID}_${String(i + 1).padStart(2, '0')}${cap ? ' ' + cap : ''}.jpg`, p.blob); n++;
      });
    }
    if (!n) { toast('No photos in the selected holes.'); return; }
    toast(`Zipping ${n} photos…`);
    const blob = await zip.generateAsync({ type: 'blob' });
    deliver(blob, `${S.project.PROJ_ID || 'Project'} photos ${today()}.zip`);
  },
  async backup() {
    await saveNow();
    const data = { app: 'gei-fieldlog', version: APP_VERSION, exported: new Date().toISOString(), project: S.project, holes: S.holes };
    deliver(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), `${S.project.PROJ_ID || 'Project'} field log backup ${today()}.json`);
  },
};
function keepScroll(fn) { const el = $('#sheet'); const y = el.scrollTop; fn(); el.scrollTop = y; }
function exportResult() {
  const x = S.lastExport; if (!x) return '';
  const r = x.report;
  return `<div class="result"><p><b>${esc(x.name)}</b><br>${x.n} hole(s): ${r.GEOL} strata, ${r.SAMP} samples, ${r.ISPT} SPTs, ${r.WSTG} water strikes, ${r.BKFL} backfill rows.</p>
    ${x.errs ? `<p class="bad">${x.errs} item(s) flagged on the Check tabs. The file was still created.</p>` : ''}
    <button class="big primary" data-a="shareExport">Save or send file…</button></div>`;
}
async function deliver(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

async function resizeImage(file, max = 1800) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(res => c.toBlob(res, 'image/jpeg', 0.82));
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-a]'); if (!el || el.tagName === 'INPUT') return;
  const a = el.dataset.a; if (!actions[a]) return;
  e.preventDefault();
  if (S.confirm && !['delRow', 'delHole', 'delProject', 'delPhoto'].includes(a)) S.confirm = null;
  actions[a](el.dataset.i, el);
});
document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.k) {
    setPath(el.dataset.k, el.value); queueSave();
    if (el.dataset.spt != null) { const p = $('#spt' + el.dataset.spt); if (p) p.textContent = sptN(S.hole.ispt[+el.dataset.spt]); }
  } else if (el.dataset.photo) {
    clearTimeout(el._t); el._t = setTimeout(async () => { const p = await DB.get('photos', el.dataset.photo); p.caption = el.value; await DB.put('photos', p); }, 400);
  } else if (el.id === 'bextra' && S.builder) { S.builder.b.extra = el.value; const pv = $('.preview'); if (pv) pv.textContent = bldText(S.builder.b); }
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.tagName === 'SELECT' && el.dataset.k) { setPath(el.dataset.k, el.value); queueSave(); }
  if (el.dataset.k && /\.depth$|LOCA_ID$/.test(el.dataset.k)) { const nav = $('.hole-nav'); if (nav) nav.innerHTML = holeNav(); $('#title').textContent = `${S.hole.LOCA_ID || 'Hole'} · ${S.project.PROJ_ID || ''}`; }
  if (el.dataset.a === 'toggleExport') actions.toggleExport(el.dataset.i, el);
  if (el.dataset.a === 'addPhoto' && el.files.length) {
    toast('Saving photo…');
    for (const f of el.files) {
      try { const blob = await resizeImage(f); await DB.put('photos', { id: uid(), holeId: S.hole.id, created: Date.now(), caption: '', blob }); }
      catch (err) { toast('Could not read that image: ' + err.message, 5000); }
    }
    el.value = ''; loadPhotos(); toast('Photo saved');
  }
  if (el.dataset.a === 'loadTemplate' && el.files[0]) {
    const f = el.files[0];
    try {
      const zip = await JSZip.loadAsync(f);
      const wbx = await zip.file('xl/workbook.xml').async('string');
      const need = ['PROJ', 'LOCA', 'GEOL', 'SAMP', 'ISPT', 'BKFL', 'HDPH'];
      const miss = need.filter(n => !wbx.includes(`name="${n}"`));
      if (miss.length) throw new Error('This does not look like the Pebble template (missing ' + miss.join(', ') + ').');
      await DB.put('kv', { blob: f, name: f.name, loaded: new Date().toISOString() }, 'template');
      toast('Pebble template saved on this iPad.'); showStorage();
    } catch (err) { toast(err.message, 6000); }
    el.value = '';
  }
  if (el.dataset.a === 'restore' && el.files[0]) {
    try {
      const d = JSON.parse(await el.files[0].text());
      if (d.app !== 'gei-fieldlog' || !d.project) throw new Error('Not a GEI Field Log backup.');
      await DB.put('projects', d.project); for (const h of d.holes) await DB.put('holes', h);
      toast(`Restored ${d.project.PROJ_ID || 'project'} with ${d.holes.length} holes.`); go('home');
    } catch (err) { toast(err.message, 6000); }
  }
});
$('#back').addEventListener('click', () => {
  if (S.builder) { actions.bclose(); return; }
  if (S.view === 'hole') go('project'); else go('home');
});

async function showStorage() {
  const ti = $('#tplInfo'), si = $('#storeInfo');
  const tpl = await DB.get('kv', 'template');
  if (ti) ti.innerHTML = tpl ? `Loaded: <b>${esc(tpl.name)}</b> (${new Date(tpl.loaded).toLocaleDateString()})` : '<b class="bad">No template loaded yet.</b> Exports need it.';
  if (si && navigator.storage?.estimate) {
    const est = await navigator.storage.estimate(); const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    si.textContent = `Using ${(est.usage / 1048576).toFixed(1)} MB. ${persisted ? 'Storage is protected from automatic clearing.' : 'Add this app to the Home Screen so iPadOS keeps the data.'}`;
  }
}

/* ---------- start ---------- */
(async function start() {
  try {
    S.settings = Object.assign({}, DEFAULT_SETTINGS, await DB.get('kv', 'settings') || {});
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    let last = null; try { last = JSON.parse(localStorage.getItem('gei-last')); } catch (e) {}
    if (last?.view === 'hole' && last.hole && await DB.get('holes', last.hole)) await go('hole', { id: last.hole, tab: last.tab });
    else if (last?.view === 'project' && last.project && await DB.get('projects', last.project)) await go('project', { id: last.project });
    else await go('home');
  } catch (e) { $('#app').innerHTML = `<section class="card"><p class="bad">Could not open storage: ${esc(e.message)}</p></section>`; }
  const mo = new MutationObserver(() => { if (S.view === 'settings') showStorage(); });
  mo.observe($('#app'), { childList: true });
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').then(reg => {
      reg.addEventListener('updatefound', () => {
        const w = reg.installing; w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) { const b = $('#update'); b.hidden = false; } });
      });
    }).catch(() => {});
  }
  $('#update').addEventListener('click', () => location.reload());
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
})();
