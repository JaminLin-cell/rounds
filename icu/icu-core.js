// ICU 值班 app: logic only (no DOM), so tests can load it. Needs ../core.js first (parseTeamPro, dates, abx helpers).
'use strict';
const ICU_KEY = 'icu.v1';

// ---------- shifts and beds (fixed) ----------
const ICU_TYPES = [['SIS','SI 支援'],['SI','SI']];
const ICU_BEDS = {
  SIS: ['2540','2541','2542','2543','2545','2546','2547','2548','2549','2550','2551','2552','2553','2555','2556'],
  SI: ['2557','2558','2559','2560','2561','2562','2563','2565','2566','2567','2568','2569','2570','2571']
};
const icuTypeName = t => (ICU_TYPES.find(x => x[0] === t) || [])[1] || '';
const icuBed = b => { const m = String(b || '').match(/(\d{4})[A-Z]?$/i); return m ? m[1] : ''; };   // S05A2541 -> 2541
const ICU_FIELDS = [['gcs','GCS'],['bp','BP'],['o2','O2'],['feeding','Feeding'],['ivf','IVF'],['abx','Abx'],['special','特別交班']];
const ICU_MED_FIELDS = ['bp','ivf','abx'];   // read from the current meds
const ICU_KEEP_DAYS = 120;                   // shift snapshots and transferred-out patients older than this are dropped

// ---------- state ----------
let I = emptyIcuState();
function emptyIcuState(){ return {version:1, patients:{}, duties:{}, shifts:{}, settings:{lastBackup:null}}; }
function newIcuPatient(mrn){
  return {mrn, name:'', age:null, sex:'', hx:'', vs:'', cc:'', problems:[], bed:'', fullBed:'', prevBed:'', bedChangedOn:null,
    since:'', out:null, lastSeen:'', adm:'', hand:{}, events:{}, meds:[], medsPrev:null, medsDate:null};
}
function migrateIcu(s){
  if(!s || !s.patients) return emptyIcuState();
  const base = emptyIcuState();
  s.duties = s.duties || {}; s.shifts = s.shifts || {};
  s.settings = {...base.settings, ...(s.settings || {})};
  for(const [k, p] of Object.entries(s.patients)) s.patients[k] = {...newIcuPatient(k), ...p};
  s.version = 1;
  return s;
}
function loadIcu(){ let s = null; try{ s = JSON.parse(localStorage.getItem(ICU_KEY)); }catch(e){} return migrateIcu(s); }
function saveIcu(){
  if(NO_SAVE) return true;
  icuStamp(I, Date.now());
  try{ localStorage.setItem(ICU_KEY, JSON.stringify(I)); return true; }catch(e){ return false; }
}
const icuIn = p => !!(p && p.bed && !p.out);
function icuCurrent(type){ const beds = ICU_BEDS[type] || []; return Object.values(I.patients).filter(p => icuIn(p) && beds.includes(p.bed)); }
function icuSetDuty(d, type){ if(ICU_BEDS[type]) I.duties[d] = type; else delete I.duties[d]; }

// ---------- BP / IVF / Abx / anticoagulants from the current meds ----------
const ICU_SKIP_FREQ = ['ONCE','STAT','PRN'];
const icuActive = meds => (meds || []).filter(m => !m.exp && !ICU_SKIP_FREQ.includes(m.f) && !/^\[到期\]/.test(m.raw || ''));
const PRESSORS = [['Norepinephrine',/norepinephrine|levophed/i],['Vasopressin',/vasopressin|pitressin/i],['Dopamine',/dopamine/i],
  ['Dobutamine',/dobutamine/i],['Epinephrine',/epinephrine|adrenaline|bosmin/i],['Nicardipine',/nicardipine|perdipine/i],['Nitroglycerin',/nitroglycerin|\bNTG\b|millisrol/i]];
const IVF_DRUGS = [['HTPN',/\btpn\b.*hepatic|hepatic.*\btpn\b/i],['TPN',/\btpn\b|parenteral nutrition|kabiven|oliclinomel/i],['Smoflipid',/smof|lipofundin/i],
  ['MTE',/m\.t\.e|trace element/i],['Essential amino acid',/essential amino/i],['KCl in D5S',/(potassium chloride|\bkcl\b).*\bD5S\b/i],
  ['D5S',/\bD5S\b|dextrose.*saline/i],['D5W',/\bD5W\b/i],['B-fluid',/b-?fluid/i],['L/R',/\bL\/?R\b|lactated ringer|ringer'?s? lactate/i],
  ['N/S',/\bN\/S\b|\bNS\b|normal saline|sodium chloride 0\.9/i]];
const ANTICOAG = [['Warfarin',/warfarin|coumadin/i],['Clopidogrel',/clopidogrel|plavix/i],['Apixaban',/apixaban|eliquis/i]];
const RECIPE = /\bin\s+(D5W|D5S|N\/?S|L\/?R|\d+\s*ml)|\brun\b|as order/i;
// Top-level (...) groups, with anything nested inside them dropped.
function topParens(s){
  const out = []; let depth = 0, buf = '';
  for(const ch of String(s || '')){
    if(ch === '(' || ch === '（'){ if(depth === 0) buf = ''; depth++; continue; }
    if(ch === ')' || ch === '）'){ if(depth > 0 && --depth === 0) out.push(buf.replace(/\s+/g, ' ').trim()); continue; }
    if(depth === 1) buf += ch;
  }
  return out;
}
const pressorRecipe = raw => topParens(raw).find(x => RECIPE.test(x)) || '';
// ONCE / STAT / PRN and [到期] items never count. Field texts, plus the pressor list for change tracking.
function icuAuto(meds){
  const bp = [], ivf = [], abx = [], anti = [];
  const add = (list, v) => { if(v && !list.includes(v)) list.push(v); };
  for(const m of icuActive(meds)){
    const raw = m.raw || m.n, pr = PRESSORS.find(x => x[1].test(m.n));
    if(pr){ if(!bp.some(x => x.name === pr[0])) bp.push({name:pr[0], recipe:pressorRecipe(raw)}); continue; }
    if(m.abx){ add(abx, abxName(abxKey(m.n))); continue; }
    const iv = IVF_DRUGS.find(x => x[1].test(m.n));
    if(iv){ add(ivf, iv[0]); continue; }
    if(/heparin/i.test(m.n)){ if(!/lock|flush/i.test(raw)) add(anti, /heparin line/i.test(raw) ? 'Heparin line' : 'Heparin'); continue; }
    const a = ANTICOAG.find(x => x[1].test(m.n)); if(a) add(anti, a[0]);
  }
  return {bp:bp.map(x => [x.name, x.recipe].filter(Boolean).join(' ')).join('; '), ivf:ivf.join(', '), abx:abx.join(', '), anti:anti.join(', '), pressors:bp};
}

// ---------- per-shift fields, carried over from the last shift written ----------
// What field f shows when shift d is opened:
//  now      written or confirmed during this shift
//  carry    the last value written (grey, "上次 11/29"); for BP / IVF / Abx only while the meds behind it are unchanged
//  changed  BP / IVF / Abx whose meds changed since then: the new value from the meds (用藥有變); prev = the old text
//  auto     never written: the value from the meds (BP / IVF / Abx)
//  empty
function icuField(p, f, d){
  const h = (p.hand || {})[f], med = ICU_MED_FIELDS.includes(f), auto = med ? icuAuto(p.meds)[f] : '';
  if(h && h.d === d) return {v:h.v, state:'now', since:d};
  if(h){
    if(med && (h.auto || '') !== auto) return {v:auto, state:'changed', since:h.d, prev:h.v};
    return {v:h.v, state:'carry', since:h.d};
  }
  if(auto) return {v:auto, state:'auto', since:null};
  return {v:'', state:'empty', since:null};
}
// Write (or, with v undefined, confirm what is shown) field f for shift d. Remembers the meds-derived value
// at that moment, so a later shift can tell whether the meds changed.
function icuSetField(p, f, d, v){
  if(v === undefined) v = icuField(p, f, d).v;
  const rec = {v:String(v || '').trim(), d};
  if(ICU_MED_FIELDS.includes(f)) rec.auto = icuAuto(p.meds)[f];
  p.hand = {...p.hand, [f]:rec};
}
// Problem list (#.) — kept across shifts.
function icuAddProblem(p, t){ t = String(t || '').replace(/^\s*#\.?\s*/, '').trim(); if(t) p.problems.push({id:uid(), t}); }
function icuRemoveProblem(p, id){ p.problems = p.problems.filter(x => x.id !== id); }
function icuMoveProblem(p, id, dir){
  const a = p.problems, i = a.findIndex(x => x.id === id), j = i + dir;
  if(i < 0 || j < 0 || j >= a.length) return;
  [a[i], a[j]] = [a[j], a[i]];
}
// Events during a shift; an event after midnight still belongs to the shift that started the day before.
function icuAddEvent(p, d, time, t){
  t = String(t || '').trim(); if(!t) return;
  const tm = String(time || '').replace(/[:：]/, '').trim();
  const list = p.events[d] = p.events[d] || [];
  list.push({id:uid(), time:/^\d{3,4}$/.test(tm) ? tm.padStart(4, '0') : '', t});
}
function icuRemoveEvent(p, d, id){
  const list = (p.events[d] || []).filter(x => x.id !== id);
  if(list.length) p.events[d] = list; else delete p.events[d];
}

// ---------- the ICU's own handoff list (problem-list format) ----------
// S05A2557   3100001甲美美    69女  20261117       (bed, MRN+name, age/sex, admission date; made-up example)
// # Main problem                                    -> problem
//   - sub-item                                      -> under the problem above (indented, or a - line right after it)
// [Underlying] / ＜Past history＞ ...                -> Phx
// ●IVF  .<fluid and rate> ...   ●Diet : NPO          -> this shift's IVF / Feeding
// No meds in this format: the meds from the last TeamPro import are kept.
const HANDOFF_HEAD = /^\s*([A-Z]?\d{2}[A-Z]\d{4}[A-Z]?|\d{4})\s+(\d{5,10})\s*([^\d\s]\S*?)\s+(\d{1,3})\s*(男|女|M|F)(?:\s+(\d{4})[\/\-.]?(\d{1,2})[\/\-.]?(\d{1,2}))?\s*$/i;
const HANDOFF_HX = /^\s*[\[［＜<〈(（]\s*(underlying|past\s*history|past\s*hx|history|基礎疾病|過去病史)[^\]］＞>〉)）]*[\]］＞>〉)）]\s*[:：]?\s*$/i;
const HANDOFF_BULLET = /^(#\s*\.?|\.|\*|•|●(?!\s*(ivf|diet|飲食))|-|\d+\s*[.)、])\s*/i;
function parseIcuHandoff(text){
  const pts = [], bad = [];
  let cur = null, mode = 'prob', last = null;
  const clean = l => l.replace(/^(?:(?:#\s*\.?|\.|\*|•|●|-|\d+\s*[.)、](?!\d))\s*)+/, '').trim();
  for(const raw of String(text || '').replace(/\r/g, '').split('\n')){
    const line = raw.replace(/\s+$/, '');
    if(!line.trim()) continue;
    const h = line.match(HANDOFF_HEAD);
    if(h){
      const sex = /男|M/i.test(h[5]) ? 'M' : 'F';
      cur = {mrn:h[2], name:h[3], age:+h[4], sex, bed:h[1].toUpperCase(), adm:h[6] ? `${h[6]}-${pad(+h[7])}-${pad(+h[8])}` : '',
        meds:[], notes:[], handoff:true, problems:[], hx:[], ivf:[], feeding:''};
      pts.push(cur); mode = 'prob'; last = null; continue;
    }
    if(!cur){ bad.push(line); continue; }
    if(HANDOFF_HX.test(line)){ mode = 'hx'; last = null; continue; }
    const ivf = line.match(/^\s*●?\s*IVF\b\s*[:：]?\s*(.*)$/i);
    if(ivf){ mode = 'ivf'; last = null; if(ivf[1].trim()) cur.ivf.push(clean(ivf[1])); continue; }
    const diet = line.match(/^\s*●?\s*(diet|飲食|feeding)\s*[:：]?\s*(.*)$/i);
    if(diet){ mode = 'prob'; last = null; cur.feeding = diet[2].trim(); continue; }
    if(mode === 'ivf'){ if(/^\s*[.\-•*]/.test(line) || /^\s/.test(line)){ cur.ivf.push(clean(line.trim())); continue; } mode = 'prob'; }
    const indented = /^\s{2,}|^\t/.test(raw);
    const sub = last && (indented || /^\s*-\s/.test(line) && !/^\s*-\s*\./.test(line) && mode === 'prob');
    const t = clean(line.trim());
    if(!t) continue;
    const list = mode === 'hx' ? cur.hx : cur.problems;
    if(sub && last) last.sub.push(t);
    else { last = {t, sub:[]}; list.push(last); }
  }
  const join = x => [x.t, ...x.sub.map(s => '- ' + s)].join('\n');
  for(const q of pts){
    q.problems = q.problems.map(join);
    q.hx = q.hx.map(x => [x.t, ...x.sub.map(s => '  - ' + s)].join('\n')).join('\n');
    q.ivf = q.ivf.join('\n');
  }
  return {pts, bad};
}
// Either format, or both pasted together: TeamPro blocks give meds; handoff blocks give problems / Phx / IVF / Diet.
function parseIcuText(text){
  const tp = parseTeamPro(text, {icu:true}), ho = parseIcuHandoff(text);
  if(!ho.pts.length) return tp;
  if(!tp.pts.length) return ho;
  const by = {}; for(const q of tp.pts) by[q.mrn] = q;
  const pts = [...tp.pts];
  for(const h of ho.pts){
    const q = by[h.mrn];
    if(q) Object.assign(q, {handoff:true, problems:h.problems, hx:h.hx, ivf:h.ivf, feeding:h.feeding, sex:q.sex || h.sex});
    else pts.push(h);
  }
  return {pts, bad:[]};
}

// ---------- import ----------
// Only patients in this shift's beds count. "Not on the list" = transferred out applies only to patients
// currently on the list in this shift's beds, never to the other shift's beds.
function planIcuImport(parsed, type){
  const beds = ICU_BEDS[type] || [];
  const pts = parsed.pts.filter(q => beds.includes(icuBed(q.bed)));
  const mrns = new Set(pts.map(q => q.mrn)), occ = new Set(pts.map(q => icuBed(q.bed)));
  return {type, pts,
    outside: parsed.pts.filter(q => !beds.includes(icuBed(q.bed))),
    newOnes: pts.filter(q => !icuIn(I.patients[q.mrn])),
    moved: pts.filter(q => { const p = I.patients[q.mrn]; return icuIn(p) && p.bed !== icuBed(q.bed); }),
    out: icuCurrent(type).filter(p => !mrns.has(p.mrn)),
    empty: beds.filter(b => !occ.has(b))};
}
function applyIcuImport(plan, outMrns, d){
  d = d || today();
  for(const q of plan.pts){
    const p = I.patients[q.mrn] = Object.assign(I.patients[q.mrn] || {}, {...newIcuPatient(q.mrn), ...(I.patients[q.mrn] || {})}), bed = icuBed(q.bed);
    if(!icuIn(p)){ p.since = d; p.out = null; p.prevBed = ''; p.bedChangedOn = null; }
    else if(p.bed !== bed){ p.prevBed = p.bed; p.bedChangedOn = d; }
    Object.assign(p, {bed, fullBed:q.bed, name:q.name, age:q.age, lastSeen:d});
    if(q.adm) p.adm = q.adm;
    if(q.sex && !p.sex) p.sex = q.sex;
    if(!q.handoff || q.meds.length){   // the handoff list has no meds: keep the last TeamPro meds
      if(p.medsDate !== d){ if(p.medsDate) p.medsPrev = p.meds; p.medsDate = d; }
      p.meds = q.meds;
    }
    if(q.handoff){   // the pasted list is the current one: it replaces problems / Phx; IVF / Diet count for this shift
      if(q.problems.length) p.problems = q.problems.map(t => ({id:uid(), t}));
      if(q.hx) p.hx = q.hx;
      if(q.ivf) icuSetField(p, 'ivf', d, q.ivf);
      if(q.feeding) icuSetField(p, 'feeding', d, q.feeding);
    }
  }
  for(const mrn of outMrns || []){ const p = I.patients[mrn]; if(p) p.out = d; }
  if(!I.duties[d]) I.duties[d] = plan.type;
  // snapshot of this shift, for "since the last shift"
  const snap = {type:plan.type, beds:{}, pressors:{}, abx:{}};
  for(const q of plan.pts){
    const a = icuAuto(I.patients[q.mrn].meds);
    snap.beds[icuBed(q.bed)] = q.mrn;
    snap.pressors[q.mrn] = a.pressors;
    snap.abx[q.mrn] = a.abx ? a.abx.split(', ') : [];
  }
  I.shifts[d] = snap;
  const keepFrom = addDays(d, -ICU_KEEP_DAYS);
  for(const k of Object.keys(I.shifts)) if(k < keepFrom) delete I.shifts[k];
  for(const p of Object.values(I.patients)) if(p.out && p.out < keepFrom) delete I.patients[p.mrn];
}

// The beds of shift d in order, with the patient in each (null = 空床); null when not on duty that day.
function icuRoster(d){
  const type = I.duties[d]; if(!type) return null;
  const snap = I.shifts[d], cur = icuCurrent(type);
  return ICU_BEDS[type].map(bed => {
    const mrn = snap && snap.type === type ? snap.beds[bed] : (cur.find(p => p.bed === bed) || {}).mrn;
    return {bed, p:(mrn && I.patients[mrn]) || null};
  });
}
// Changes since the last imported shift of the same type (same beds).
function icuChanges(d){
  const cur = I.shifts[d]; if(!cur) return null;
  const pd = Object.keys(I.shifts).filter(k => k < d && I.shifts[k].type === cur.type).sort().pop();
  if(!pd) return null;
  const prev = I.shifts[pd];
  const where = snap => { const m = {}; for(const [b, mrn] of Object.entries(snap.beds)) m[mrn] = b; return m; };
  const A = where(prev), B = where(cur);
  const res = {since:pd, admitted:[], out:[], moved:[], abx:[], pressors:[]};
  for(const [mrn, bed] of Object.entries(B)){
    if(!(mrn in A)){ res.admitted.push({mrn, bed}); continue; }
    if(A[mrn] !== bed) res.moved.push({mrn, from:A[mrn], to:bed});
    const ab = prev.abx[mrn] || [], bb = cur.abx[mrn] || [];
    const added = bb.filter(x => !ab.includes(x)), stopped = ab.filter(x => !bb.includes(x));
    if(added.length || stopped.length) res.abx.push({mrn, bed, added, stopped});
    const pa = prev.pressors[mrn] || [], pb = cur.pressors[mrn] || [];
    const pr = {mrn, bed,
      added: pb.filter(x => !pa.some(y => y.name === x.name)).map(x => x.name),
      stopped: pa.filter(x => !pb.some(y => y.name === x.name)).map(x => x.name),
      changed: pb.filter(x => pa.some(y => y.name === x.name && y.recipe !== x.recipe)).map(x => x.name)};
    if(pr.added.length || pr.stopped.length || pr.changed.length) res.pressors.push(pr);
  }
  for(const [mrn, bed] of Object.entries(A)) if(!(mrn in B)) res.out.push({mrn, bed});
  return res;
}

// ---------- iCloud sync (same scheme as the 查房 app: per item, last change wins) ----------
// Items: p:<mrn> patients, h:<date> shift snapshots, d:duties. Settings stay on each device.
let ISNAP = null;
function icuSyncItems(s){
  const m = {};
  for(const [k, p] of Object.entries(s.patients || {})) m['p:' + k] = p;
  for(const [k, x] of Object.entries(s.shifts || {})) m['h:' + k] = x;
  m['d:duties'] = s.duties || {};
  return m;
}
function icuSyncMeta(s){ s.sync = s.sync || {}; s.sync.mt = s.sync.mt || {}; s.sync.tomb = s.sync.tomb || {}; return s.sync; }
function icuStamp(s, now){
  const meta = icuSyncMeta(s), cur = {};
  for(const [k, v] of Object.entries(icuSyncItems(s))){
    cur[k] = JSON.stringify(v);
    if(ISNAP && ISNAP[k] !== cur[k]){ meta.mt[k] = now; delete meta.tomb[k]; }
  }
  if(ISNAP) for(const k of Object.keys(ISNAP)) if(!(k in cur) && k !== 'd:duties'){ meta.tomb[k] = now; delete meta.mt[k]; }
  ISNAP = cur;
}
function icuResetSnap(s){ ISNAP = null; icuStamp(s, 0); }
function icuGetItem(s, k){
  const id = k.slice(2);
  if(k[0] === 'p') return (s.patients || {})[id];
  if(k[0] === 'h') return (s.shifts || {})[id];
  if(k === 'd:duties') return s.duties;
}
function icuSetItem(s, k, v){
  const id = k.slice(2);
  if(k === 'd:duties'){ s.duties = v || {}; return; }
  const box = k[0] === 'p' ? 'patients' : k[0] === 'h' ? 'shifts' : null;
  if(box){ if(v === undefined) delete s[box][id]; else s[box][id] = v; }
}
// Merge `remote` into a copy of `local`. Returns {state, got, added, removed, kept} (lists of item keys).
function icuMerge(local, remote){
  const out = migrateIcu(JSON.parse(JSON.stringify(local))), rem = migrateIcu(JSON.parse(JSON.stringify(remote)));
  const L = icuSyncMeta(out), R = icuSyncMeta(rem);
  const fresh = !Object.keys(local.patients || {}).length && !Object.keys(L.mt).length && !Object.keys(L.tomb).length;
  const li = icuSyncItems(out), ri = icuSyncItems(rem);
  const keys = new Set([...Object.keys(li), ...Object.keys(ri), ...Object.keys(L.tomb), ...Object.keys(R.tomb)]);
  const res = {got:[], added:[], removed:[], kept:[]};
  const side = (items, M, k) => k in items ? {v:items[k], t:M.mt[k] || 0} : M.tomb[k] ? {del:true, t:M.tomb[k]} : null;
  for(const k of keys){
    const l = side(li, L, k), r = side(ri, R, k);
    if(!r){ if(l && !l.del) res.kept.push(k); continue; }
    const same = l && !l.del && !r.del && JSON.stringify(l.v) === JSON.stringify(r.v);
    if(same){ if(r.t > l.t) L.mt[k] = r.t; continue; }
    const takeRemote = !l || r.t > l.t || (r.t === l.t && fresh);
    if(takeRemote){
      if(r.del){ if(l && !l.del){ icuSetItem(out, k, undefined); res.removed.push(k); } L.tomb[k] = r.t; delete L.mt[k]; }
      else { icuSetItem(out, k, JSON.parse(JSON.stringify(r.v))); (l && !l.del ? res.got : res.added).push(k); L.mt[k] = r.t; delete L.tomb[k]; }
    } else if(l.t > r.t && !(l.del && r.del)) res.kept.push(k);
  }
  res.state = migrateIcu(out);
  return res;
}
// The file written to iCloud Drive: everything except this device's settings.
function icuSyncFile(s, device, now){
  const o = JSON.parse(JSON.stringify(s));
  delete o.settings;
  o.app = 'icu';
  o.syncFrom = {device, at:now};
  return o;
}
