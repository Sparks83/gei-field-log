// Writes field data into a copy of the Pebble Geo Excel template.
// Works at XML level so the template's protection, styles, data validation
// lists and the "PG" import flag (PROJ!A24) are kept exactly as Pebble ships them.
'use strict';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

// Column maps: sheet -> first data row, then [column letter, field, type]
// type: s = text, n = number if numeric else text, d = date (Excel serial)
const SHEETS = {
  LOCA: { row: 11, cols: [['B','LOCA_ID','s'],['C','LOCA_TYPE','s'],['D','LOCA_NATE','n'],['E','LOCA_NATN','n'],['F','LOCA_GL','n'],['G','LOCA_REM','s'],['H','LOCA_STAR','d'],['I','LOCA_ENDD','d'],['J','LOCA_CLST','s']] },
  HDPH: { row: 10, cols: [['B','LOCA_ID','s'],['C','top','n'],['D','base','n'],['E','type','s'],['F','exc','s'],['G','stab','s'],['H','diml','n'],['I','dimw','n'],['J','log','s']] },
  GEOL: { row: 10, cols: [['B','LOCA_ID','s'],['C','top','n'],['D','base','n'],['E','desc','s'],['F','leg','s'],['G','geol','s'],['H','geo2','s'],['I','bgs','s'],['J','form','s']] },
  DETL: { row: 10, cols: [['B','LOCA_ID','s'],['C','top','n'],['D','base','n'],['E','desc','s']] },
  SAMP: { row: 10, cols: [['B','LOCA_ID','s'],['C','ref','s'],['D','type','s'],['E','top','n'],['F','base','n'],['G','sid','s'],['H','ublo','n'],['I','recv','n'],['J','dtim','s']] },
  WSTG: { row: 10, cols: [['B','LOCA_ID','s'],['C','dpth','n'],['D','seal','n'],['E','cas','n'],['F','dtim','s'],['G','rem','s']] },
  WSTD: { row: 10, cols: [['B','LOCA_ID','s'],['C','dpth','n'],['D','nmin','n'],['E','post','n'],['F','rem','s']] },
  BKFL: { row: 10, cols: [['B','LOCA_ID','s'],['C','top','n'],['D','base','n'],['E','leg','s']] },
  PIPE: { row: 10, cols: [['B','LOCA_ID','s'],['C','ref','s'],['D','top','n'],['E','base','n'],['F','type','s'],['G','diam','n']] },
  ISPT: { row: 10, cols: [['B','LOCA_ID','s'],['C','top','n'],['D','type','s'],['E','cas','n'],['F','wat','n'],['G','ham','s'],['H','erat','n'],
          ['I','inc1','n'],['J','inc2','n'],['K','inc3','n'],['L','inc4','n'],['M','inc5','n'],['N','inc6','n'],
          ['O','pen1','n'],['P','pen2','n'],['Q','pen3','n'],['R','pen4','n'],['S','pen5','n'],['T','pen6','n']] },
  IVAN: { row: 10, cols: [['B','LOCA_ID','s'],['C','dpth','n'],['D','tesn','s'],['E','ivan','n'],['F','ivar','n']] },
  IPEN: { row: 10, cols: [['B','LOCA_ID','s'],['C','dpth','n'],['D','tesn','s'],['E','ipen','n']] },
  DREM: { row: 10, cols: [['B','LOCA_ID','s'],['C','top','n'],['D','base','n'],['E','rem','s']] },
};
const PROJ_CELLS = [['C5','PROJ_ID'],['C6','PROJ_NAME'],['C7','PROJ_LOC'],['C8','PROJ_CLNT'],['C9','PROJ_CONT'],['C10','PROJ_ENG'],['C11','PROJ_MEMO']];

function colNum(c) { let n = 0; for (const ch of c) n = n * 26 + ch.charCodeAt(0) - 64; return n; }
function splitRef(r) { const m = /^([A-Z]+)(\d+)$/.exec(r); return [m[1], +m[2]]; }
function dateSerial(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); if (!m) return null;
  return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 864e5);
}

// Flatten a project's holes into sheet rows
function buildRows(holes) {
  const out = {}; for (const k in SHEETS) out[k] = [];
  for (const h of holes) {
    const id = h.LOCA_ID;
    out.LOCA.push(h);
    const depth = num(h.depth);
    (h.hdph || []).forEach(r => out.HDPH.push({ ...r, LOCA_ID: id, base: r.base !== '' && r.base != null ? r.base : (depth ?? '') }));
    (h.geol || []).forEach(r => out.GEOL.push({ ...r, LOCA_ID: id }));
    (h.detl || []).forEach(r => out.DETL.push({ ...r, LOCA_ID: id }));
    (h.samp || []).forEach(r => out.SAMP.push({ ...r, LOCA_ID: id }));
    (h.wstg || []).forEach(w => {
      out.WSTG.push({ ...w, LOCA_ID: id });
      (w.readings || []).forEach(r => out.WSTD.push({ ...r, dpth: w.dpth, LOCA_ID: id }));
    });
    (h.bkfl || []).forEach(r => out.BKFL.push({ ...r, LOCA_ID: id }));
    (h.pipe || []).forEach(r => out.PIPE.push({ ...r, LOCA_ID: id }));
    (h.ispt || []).forEach(r => {
      const o = { ...r, LOCA_ID: id };
      for (let i = 0; i < 6; i++) { o['inc' + (i + 1)] = (r.inc || [])[i]; o['pen' + (i + 1)] = (r.pen || [])[i]; }
      // drop penetrations for increments that were not driven
      for (let i = 1; i <= 6; i++) if (o['inc' + i] === '' || o['inc' + i] == null) o['pen' + i] = '';
      out.ISPT.push(o);
    });
    (h.ivan || []).forEach(r => out.IVAN.push({ ...r, LOCA_ID: id }));
    (h.ipen || []).forEach(r => out.IPEN.push({ ...r, LOCA_ID: id }));
    (h.drem || []).forEach(r => out.DREM.push({ ...r, LOCA_ID: id }));
  }
  return out;
}
function num(v) { if (v === '' || v == null) return null; const n = Number(String(v).trim()); return isFinite(n) ? n : null; }

async function fillTemplate(templateBlob, project, holes) {
  const zip = await JSZip.loadAsync(templateBlob);
  const P = new DOMParser(), S = new XMLSerializer();
  const read = async p => P.parseFromString(await zip.file(p).async('string'), 'application/xml');

  // map sheet names to their xml parts
  const wb = await read('xl/workbook.xml');
  const rels = await read('xl/_rels/workbook.xml.rels');
  const target = {};
  for (const r of rels.getElementsByTagName('Relationship')) target[r.getAttribute('Id')] = r.getAttribute('Target');
  const sheetPath = {};
  for (const s of wb.getElementsByTagName('sheet')) {
    const rid = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    let t = target[rid]; t = t.startsWith('/') ? t.slice(1) : 'xl/' + t;
    sheetPath[s.getAttribute('name')] = t;
  }

  // shared strings
  const sstPath = 'xl/sharedStrings.xml';
  const sst = await read(sstPath);
  const sstRoot = sst.documentElement;
  const sstIndex = new Map();
  let n = 0;
  for (const si of sstRoot.getElementsByTagName('si')) { if (!sstIndex.has(si.textContent)) sstIndex.set(si.textContent, n); n++; }
  let sstCount = n, added = 0;
  const addStr = str => {
    if (sstIndex.has(str)) return sstIndex.get(str);
    const si = sst.createElementNS(NS, 'si'), t = sst.createElementNS(NS, 't');
    t.setAttribute('xml:space', 'preserve'); t.textContent = str; si.appendChild(t); sstRoot.appendChild(si);
    sstIndex.set(str, sstCount); added++; return sstCount++;
  };

  const report = {};
  const writeSheet = async (name, cells) => {
    const path = sheetPath[name]; if (!path) throw new Error('Template has no sheet ' + name);
    const doc = await read(path);
    const sd = doc.getElementsByTagName('sheetData')[0];
    const rows = new Map();
    for (const r of sd.children) rows.set(+r.getAttribute('r'), r);
    for (const [ref, value, type] of cells) {
      const [col, rn] = splitRef(ref);
      let row = rows.get(rn);
      if (!row) {
        row = doc.createElementNS(NS, 'row'); row.setAttribute('r', rn);
        let after = null; for (const [k, el] of rows) if (k > rn && (!after || k < +after.getAttribute('r'))) after = el;
        sd.insertBefore(row, after); rows.set(rn, row);
      }
      let c = null, next = null;
      for (const el of row.children) {
        const [cc] = splitRef(el.getAttribute('r'));
        if (cc === col) { c = el; break; }
        if (colNum(cc) > colNum(col)) { next = el; break; }
      }
      if (!c) { c = doc.createElementNS(NS, 'c'); c.setAttribute('r', ref); row.insertBefore(c, next); }
      while (c.firstChild) c.removeChild(c.firstChild);
      c.removeAttribute('t');
      if (value === '' || value == null) continue;
      const v = doc.createElementNS(NS, 'v');
      if (type === 'num') { v.textContent = String(value); }
      else { c.setAttribute('t', 's'); v.textContent = String(addStr(String(value))); }
      c.appendChild(v);
    }
    zip.file(path, S.serializeToString(doc), { createFolders: false });
  };

  // PROJ
  await writeSheet('PROJ', PROJ_CELLS.map(([ref, f]) => [ref, (project[f] ?? '').toString().trim(), 'str']));

  const data = buildRows(holes);
  for (const [name, def] of Object.entries(SHEETS)) {
    const rows = data[name]; report[name] = rows.length;
    if (!rows.length) continue;
    const cells = [];
    rows.forEach((r, i) => {
      const rn = def.row + i;
      for (const [col, f, t] of def.cols) {
        let v = r[f]; if (v == null) v = '';
        v = typeof v === 'string' ? v.trim() : v;
        if (v === '') continue;
        if (t === 'd') { const d = dateSerial(v); cells.push([col + rn, d ?? v, d != null ? 'num' : 'str']); }
        else if (t === 'n' && num(v) != null) cells.push([col + rn, num(v), 'num']);
        else cells.push([col + rn, v, 'str']);
      }
    });
    await writeSheet(name, cells);
  }

  if (added) {
    sstRoot.setAttribute('uniqueCount', String(sstCount));
    const cnt = +sstRoot.getAttribute('count') || 0; sstRoot.setAttribute('count', String(cnt + added));
    zip.file(sstPath, S.serializeToString(sst), { createFolders: false });
  }
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  return { blob, report };
}
