'use strict';
// Core logic shared by the app (index.html) and the tests (../tests/). No DOM access here.

// ---------- constants ----------
const KEY = 'rounds.v1';
let TODAY_OVERRIDE = null;          // tests pin "today"
let NO_SAVE = false;                // tests never touch the app's storage
// [key, label, low, high] — one shared reference range, no sex adjustment
// [key, label, low, high]: the ranges are only a fallback; flags read from the HIS screen (p.labFlags) win.
const LAB_KEYS = [
  ['WBC','WBC',4,10],['Hb','Hb',12,17],['Plt','Plt',150,400],['CRP','CRP',null,5],
  ['BUN','BUN',6,20],['Crea','Crea',0.6,1.3],['Na','Na',135,145],['K','K',3.5,5.1],
  ['AST','AST',null,40],['ALT','ALT',null,40],['ALKP','ALK-P',null,null],['GGT','GGT',null,null],
  ['BilT','Bil-T',null,1.2],['BilD','D-Bil',null,null],['Alb','Albumin',3.5,null],['INR','INR',null,null],
  ['Lac','Lactate',null,null]
];
const LAB_SETS = [
  ['全套','CBC/DC, BUN/Crea, AST/ALT/Bil-T, Na/K, CRP'],['CBC/DC','CBC/DC'],['BCS','BUN/Crea, Na/K'],
  ['肝功能','AST/ALT/Bil-T'],['CRP','CRP']
];
const DIETS = ['NG decompression','NG clamp','NPO','Sip water','Clear liquid','Full liquid','Soft','Full'];
const IVF_TYPES = ['NS','LR','D5S','D5W','B-fluid','TPN'];
const IVF_SPECIAL = ['Keep open','On lock'];
const IVF_RATES = Array.from({length:30}, (_, i) => (i + 1) * 10);   // wheel: 10 … 300 mL/hr
const TUBES = ['Foley','VB(L)','VB(R)','JP','NG','DJ(L)','DJ(R)','PCN(L)','PCN(R)','Cystostomy','T-tube','PTCD','PTGBD','Hemovac'];
// Image orders, two steps: category, then items (multi). [item, text in the order]; contrast = +/- Contrast choice.
const IMAGE_CATS = [
  {k:'X光', items:[['CXR','CXR'],['KUB','KUB'],['Abdomen','Abdomen X-ray']]},
  {k:'Echo', items:[['Kidney','Kidney echo'],['Liver','Liver echo'],['RU','RU echo'],['TRUS','TRUS']]},
  {k:'CT', items:[['Brain'],['Chest'],['Abdomen']], contrast:true},
  {k:'MRI', items:[['Brain'],['Abdomen'],['Liver'],['Prostate']], contrast:true},
  {k:'麻評', items:[['2D','2D echo'],['Thallium','Thallium scan'],['肺功能','肺功能']]},
  {k:'其他', items:[['Bone scan'],['PET'],['Angio'],['Cystography'],['IVP']], other:true}
];
const ORDER_TUBES = ['Foley','NG','VB','T-tube','PTCD','PTGBD','JP','Hemovac'];
const RTC_SLOTS = ['AM','PM','都可'];
const VB_COLORS = ['Fresh blood','Dark red','Serosanguineous','Ascites','Turbid','其他'];
const FOLEY_COLORS = ['Clear','Pink','Light red','Hematuria','Clot','其他'];
const CULTURE_SITES = ['U/C','B/C','Sp/C','W/C','Pus/C'];
// Quick-pick antibiotics for Current status (first word is the key, matching names from the med list)
const ABX_CHOICES = ['Cefazolin','Cefuroxime','Ceftriaxone','Flomoxef','Cefepime','Tazocin','Unasyn','Ertapenem','Meropenem','Levofloxacin','Ciprofloxacin','Gentamicin','Vancomycin','Teicoplanin','Metronidazole'];
const DEFAULT_PROCS = ['RARP','RANUx','RAPN','TURBT','TURP','RIRS','PCNL','URS'];
const DEFAULT_ROOMS = ['9','10','11','12','38','39','53'];
const DEFAULT_ROBOT_ROOMS = ['10','38','39','53'];
const DEFAULT_CHECKLIST = [
  {id:'anes', label:'麻醉評估', when:'all'},
  {id:'consent', label:'自費同意書', when:'all'},
  {id:'img', label:'影像已確認', when:'all'},
  {id:'anti', label:'抗凝藥已停', when:'anti'},
  {id:'call', label:'已聯絡病人報到', when:'outpatient'}
];
const PREOP_DAYS = 3;               // every checklist item is due 3 days before surgery
const CARDS = [['dx','主診斷'],['board','留言板'],['status','Current status'],['preop','術前準備'],['tpr','Vital sign'],['io','I/O'],['labs','Lab'],['orders','Order'],['meds','用藥']];
const ABX_RE = /cef|ceph|penem|piperacillin|tazobactam|tazocin|betamycin|ampicillin|amoxy?cillin|clavulan|sulbactam|unasyn|augmentin|curam|oxacillin|penicillin|vancomycin|teicoplanin|floxacin|metronidazole|gentamicin|amikacin|colistin|cycline|clindamycin|baktar|sulfamethoxazole|trimethoprim|fluconazole|micafungin|anidulafungin|voriconazole|isavuconazole|nitrofurantoin|fosfomycin|linezolid|daptomycin|azithromycin|clarithromycin|flomoxef|cefa/i;
// Typical pre-op hold days (reference only; follow attending / anesthesia instructions)
const ANTI = [
  ['Aspirin',/aspirin|bokey|\basa\b/i,7],['Clopidogrel',/clopidogrel|plavix/i,5],['Ticagrelor',/ticagrelor|brilinta/i,5],
  ['Prasugrel',/prasugrel|efient/i,7],['Cilostazol',/cilostazol|pletaal/i,2],['Warfarin',/warfarin|coumadin/i,5],
  ['Rivaroxaban',/rivaroxaban|xarelto/i,2],['Apixaban',/apixaban|eliquis/i,2],['Edoxaban',/edoxaban|lixiana/i,2],
  ['Dabigatran',/dabigatran|pradaxa/i,2]
];
const WD = '日一二三四五六';
const ROBOT_RE = /^RA|robot|da ?vinci|達文西/i;

// ---------- date & text helpers ----------
const pad = n => String(n).padStart(2,'0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const today = () => TODAY_OVERRIDE || ymd(new Date());
const dayDiff = (a,b) => Math.round((new Date(b+'T00:00') - new Date(a+'T00:00'))/864e5);
const addDays = (s, n) => { const d = new Date(s+'T00:00'); d.setDate(d.getDate()+n); return ymd(d); };
const md = s => s ? `${+s.slice(5,7)}/${+s.slice(8,10)}` : '';
const wd = s => WD[new Date(s+'T00:00').getDay()];
const ym = s => s.slice(0,7);
const uid = () => Math.random().toString(36).slice(2,10);
const has = v => v !== null && v !== undefined && v !== '';
const stripHash = s => String(s||'').replace(/^\s*#\s*/, '');
// S03F0321A -> 3F21A, S10G1072A -> 10G72A (wing letter kept), S05F2599 -> 5F2599 (bed number doesn't repeat the floor)
// 留言板 oldest first: an exam result goes by the exam's date, anything else by when it was written
const boardDay = x => (x.ex && x.exDate) || (x.at ? ymd(new Date(x.at)) : '');   // local day: 'at' is stored in UTC
const boardKey = x => boardDay(x) + (x.at || '');
const byBoardTime = (a, b) => boardKey(a).localeCompare(boardKey(b));
function bedShort(b){
  const m = String(b||'').match(/^[A-Z]*?0*(\d+)([A-Z])(\d{4})([A-Z]?)$/i);
  if(!m) return b || '';
  const [, fl, wing, num, suf] = m;
  const bed = num.slice(0,2) === pad(fl) ? num.slice(2) : num;
  return `${fl}${wing.toUpperCase()}${bed}${suf.toUpperCase()}`;
}
// Bed order: imported "S08F1010C" and hand-typed "8F10C" / "8f10c" sort as the same thing, numerically (8F before 10G); no bed last.
const bedKey = b => bedShort(String(b || '').trim()).toUpperCase();
const byBed = (a, b) => { const x = bedKey(a.bed), y = bedKey(b.bed); return (!x - !y) || x.localeCompare(y, 'en', {numeric:true}); };
function mdToYmd(mo, d, ref){
  const y = +ref.slice(0,4);
  const s = `${y}-${pad(mo)}-${pad(d)}`;
  return dayDiff(s, ref) > 180 ? `${y+1}-${pad(mo)}-${pad(d)}` : s;
}
// Before surgery: "11/5"; surgery day: "OP"; after: "POD n".
function podLabel(opDate, d){
  if(!opDate) return '';
  const n = dayDiff(opDate, d);
  return n < 0 ? md(opDate) : n === 0 ? 'OP' : `POD${n}`;
}
// "POD1" / "OP" / "今天" / "昨天" / "11/5" / "2026-11-05" -> date, relative to base (the date being viewed).
function parseOpInput(s, base){
  s = String(s||'').trim(); if(!s) return '';
  let m;
  if((m = s.match(/^POD\s*#?\s*(\d+)$/i))) return addDays(base, -m[1]);
  if(/^(OP|今天|today)$/i.test(s)) return base;
  if(/^(昨天|yesterday)$/i.test(s)) return addDays(base, -1);
  if(/^(明天|tomorrow)$/i.test(s)) return addDays(base, 1);
  if((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  if((m = s.match(/^(\d{1,2})\/(\d{1,2})$/))) return mdToYmd(m[1], m[2], base);
  return null;
}
// W1 = Monday ... W7 = Sunday; the first such day after `from`.
function nextWeekday(from, w){
  const target = w % 7;
  for(let i = 1; i <= 7; i++){ const d = addDays(from, i); if(new Date(d+'T00:00').getDay() === target) return d; }
}

// ---------- state ----------
let S = emptyState();
function emptyState(){
  return {version:2, patients:{}, surgeries:{}, attendings:[], months:{}, settings:{
    filter:'', layout:CARDS.map(c => c[0]), hidden:[], procedures:[...DEFAULT_PROCS], rooms:[...DEFAULT_ROOMS],
    robotRooms:[...DEFAULT_ROBOT_ROOMS], checklist:DEFAULT_CHECKLIST.map(c => ({...c})), lastBackup:null,
    shiftAtts:['MA6413'], oneLine:{uo:true, vit:true, abx:true}
  }};
}
function emptyStatus(){ return {diet:null, ivf:null, tubes:[], exams:[], cultures:[], next:[]}; }
function migrate(s){
  if(!s || !s.patients) return emptyState();
  const base = emptyState();
  s.surgeries = s.surgeries || {};
  s.attendings = s.attendings || [];
  s.months = s.months || {};
  s.settings = {...base.settings, ...(s.settings || {})};
  s.settings.layout = s.settings.layout.filter(id => CARDS.some(c => c[0] === id));   // retired cards (e.g. 病程) drop out
  s.settings.hidden = (s.settings.hidden || []).filter(id => CARDS.some(c => c[0] === id));
  if(!s.settings.layout.includes('tpr')){ const i = s.settings.layout.indexOf('io'); s.settings.layout.splice(i < 0 ? s.settings.layout.length : i, 0, 'tpr'); }
  for(const c of CARDS) if(!s.settings.layout.includes(c[0])) s.settings.layout.push(c[0]);
  // once: 留言板 moves up to right under 主診斷 (the space saved by collapsing Underlying)
  if(!s.settings.boardUp){ const L = s.settings.layout.filter(id => id !== 'board'); L.splice(L.indexOf('dx') + 1, 0, 'board'); s.settings.layout = L; s.settings.boardUp = true; }
  // once: exams saved as one line (「2D echo, Thallium」) become one exam each, keeping their date
  const exSplit = !s.settings.examSplit; if(exSplit) s.settings.examSplit = true;
  if(exSplit) for(const p of Object.values(s.patients)){ const st = p.status; if(!st || !st.exams) continue;
    st.exams = st.exams.flatMap(e => { const xs = splitExams(e.text); return xs.length > 1 ? xs.map((x, i) => ({...e, id:i ? uid() : e.id, text:x})) : [e]; }); }
  // once, when exams started being followed from their Kardex day: ones already past are taken as followed
  const exMig = !s.settings.examFollowFrom; if(exMig) s.settings.examFollowFrom = today();
  for(const p of Object.values(s.patients)){
    if(exMig) for(const e of (p.status && p.status.exams) || []) if(e.date && e.date < today() && !e.seen) e.seen = today();
    if(p.active === false && !p.dischargedOn && !p.planned) p.dischargedOn = p.lastSeen || today();
    if(p.planned && !p.adm && !p.plannedAdm) p.plannedAdm = p.opDate || today();
    delete p.active;
    p.short = stripHash(p.short); p.dx = stripHash(p.dx);
    p.status = {...emptyStatus(), ...(p.status || {})};
    p.todos = p.todos || []; p.labs = p.labs || {}; p.io = p.io || {}; p.meds = p.meds || []; p.abx = p.abx || {}; p.abxManual = p.abxManual || {}; p.history = p.history || [];
    p.tpr = p.tpr || []; p.labFlags = p.labFlags || {}; p.track = p.track || {}; p.board = p.board || [];
    if(!p.vit) p.vit = tprToVit(p.tpr);   // older full TPR rows -> abnormal-only records
    p.course = p.course || []; p.plan = p.plan || []; p.flags = p.flags || []; p.pending = p.pending || []; p.locked = p.locked || [];
    delete p.rawNote;
    for(const d of Object.keys(p.io)){
      for(const it of p.io[d].items || []) if(!it.cat){ it.cat = guessCat(it.name); if(has(it.value) && !has(it.total)) it.total = it.value; delete it.value; }
    }
  }
  s.version = 2;
  return s;
}
function loadState(){
  let s = null;
  try{ s = JSON.parse(localStorage.getItem(KEY)); }catch(e){}
  return migrate(s);
}
function saveState(){
  if(NO_SAVE) return true;
  stampChanges(S, Date.now());
  try{ localStorage.setItem(KEY, JSON.stringify(S)); return true; }catch(e){ return false; }
}

// ================= sync between devices (iPhone <-> Mac) via a file in iCloud Drive =================
// Every patient, surgery, month and the shared settings is an "item" with a key. Each save compares items
// with the last saved copy and stamps the changed ones with the time (s.sync.mt) and removed ones with a
// tombstone (s.sync.tomb). Merging two copies keeps, item by item, whichever side changed it last.
const LOCAL_SETTINGS = ['apiKey','lastBackup','lastSync','medsOpen','filter'];   // stay on each device
let SNAP = null;   // item key -> JSON of the last saved version (null = not yet seen this session)
function syncItems(s){
  const m = {};
  for(const [k, p] of Object.entries(s.patients || {})) m['p:' + k] = p;
  for(const [k, x] of Object.entries(s.surgeries || {})) m['s:' + k] = x;
  for(const [k, x] of Object.entries(s.months || {})) m['m:' + k] = x;
  const st = {}; for(const [k, v] of Object.entries(s.settings || {})) if(!LOCAL_SETTINGS.includes(k)) st[k] = v;
  m['c:settings'] = st;
  return m;
}
function syncMeta(s){ s.sync = s.sync || {}; s.sync.mt = s.sync.mt || {}; s.sync.tomb = s.sync.tomb || {}; return s.sync; }
function stampChanges(s, now){
  const meta = syncMeta(s), cur = {};
  for(const [k, v] of Object.entries(syncItems(s))){
    cur[k] = JSON.stringify(v);
    if(SNAP && SNAP[k] !== cur[k]){ meta.mt[k] = now; delete meta.tomb[k]; }
  }
  if(SNAP) for(const k of Object.keys(SNAP)) if(!(k in cur) && k[0] !== 'c'){ meta.tomb[k] = now; delete meta.mt[k]; }
  SNAP = cur;
}
// Take the current state as the baseline without stamping anything (after load / after a merge).
function resetSnap(s){ SNAP = null; stampChanges(s, 0); }
function getItem(s, k){
  const id = k.slice(2);
  if(k[0] === 'p') return (s.patients || {})[id];
  if(k[0] === 's') return (s.surgeries || {})[id];
  if(k[0] === 'm') return (s.months || {})[id];
  if(k === 'c:settings') return syncItems(s)['c:settings'];
}
function setItem(s, k, v){
  const id = k.slice(2);
  const box = k[0] === 'p' ? 'patients' : k[0] === 's' ? 'surgeries' : k[0] === 'm' ? 'months' : null;
  if(box){ if(v === undefined) delete s[box][id]; else s[box][id] = v; return; }
  if(k === 'c:settings'){ const keep = {}; for(const x of LOCAL_SETTINGS) if(x in s.settings) keep[x] = s.settings[x]; s.settings = {...v, ...keep}; }
}
// Merge `remote` into a copy of `local`. Returns {state, got, added, removed, kept} (lists of item keys).
//  got/added/removed: what came from the other device; kept: items this device has newer (send them back).
function mergeState(local, remote){
  const out = migrate(JSON.parse(JSON.stringify(local))), rem = migrate(JSON.parse(JSON.stringify(remote)));
  const L = syncMeta(out), R = syncMeta(rem);
  // a device that has never had any data takes the other side whenever neither has a timestamp
  const fresh = !Object.keys(local.patients || {}).length && !Object.keys(L.mt).length && !Object.keys(L.tomb).length;
  const li = syncItems(out), ri = syncItems(rem);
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
      if(r.del){ if(l && !l.del){ setItem(out, k, undefined); res.removed.push(k); } L.tomb[k] = r.t; delete L.mt[k]; }
      else { setItem(out, k, JSON.parse(JSON.stringify(r.v))); (l && !l.del ? res.got : res.added).push(k); L.mt[k] = r.t; delete L.tomb[k]; }
    } else if(l.t > r.t && !(l.del && r.del)) res.kept.push(k);   // this device changed it later (or deleted it)
  }
  out.attendings = [...new Set([...(out.attendings || []), ...(rem.attendings || [])])];
  res.state = migrate(out);
  return res;
}
// The file written to iCloud Drive: everything except what stays on this device (API key etc.).
function syncFile(s, device, now){
  const o = JSON.parse(JSON.stringify(s));
  for(const k of LOCAL_SETTINGS) delete o.settings[k];
  o.syncFrom = {device, at:now};
  return o;
}
function newPatient(mrn){ return {mrn, labs:{}, labFlags:{}, tpr:[], track:{}, io:{}, todos:[], abx:{}, abxManual:{}, meds:[], history:[], status:emptyStatus(), course:[], plan:[], flags:[], pending:[], locked:[]}; }

// ---------- list membership by date ----------
const isPending = p => !!(p.planned && !p.adm);   // pre-admission, not yet seen in TeamPro
// Which stay (current or past) puts this patient on the list for date d.
function stayOn(p, d){
  const start = p.adm || p.plannedAdm;
  const projectedOut = !p.dischargedOn && p.mbd && d > p.mbd && d > today();   // expected discharge, future views only
  if(start && start <= d && (!p.dischargedOn || d < p.dischargedOn) && !projectedOut) return {current:true};
  for(const h of p.history || []) if(h.adm <= d && (!h.dischargedOn || d < h.dischargedOn)) return {current:false, dx:h.dx, opDate:h.opDate};
  return null;
}
function attOrder(p){ const i = S.attendings.indexOf(p.attending); return i < 0 ? 999 : i; }
function patientsOn(d, filter){
  return Object.values(S.patients).filter(p => (!filter || p.attending === filter) && stayOn(p, d))
    .sort((a,b) => attOrder(a) - attOrder(b) || byBed(a, b));
}
const admittedNow = p => { if(isPending(p)) return false; const st = stayOn(p, today()); return !!(st && st.current); };

// List label: short dx with live counters ("Abx D3", "C3D2"); the POD/OP date is shown separately.
function displayShort(p, d){
  let s = p.short || p.dx || '';
  const starts = abxList(p).map(a => a.start).sort();
  if(starts.length) s = s.replace(/\bAbx(\s*D\d+)?\b/i, `Abx D${dayDiff(starts[0], d) + 1}`);
  if(p.cycle && p.cycle.d1) s = s.replace(/\bC\d+\s*D\d+\b/i, `C${p.cycle.c}D${dayDiff(p.cycle.d1, d) + 1}`);
  return s;
}

// ---------- TeamPro parsing ----------
const HEAD = /病歷號[:：]\s*(\d+)\s+姓名[:：]\s*(\S+)\s+年齡[:：]\s*(\d+)\s+(\S+)\s+入院日期[:：]\s*(\d{4})\/(\d{1,2})\/(\d{1,2})/;
const MED = /^(.+?)\s+([\d.\/]+)\s*(PC|MG|GT|BT|PU|PK|ML|UN|IU|U|G|GM|MCG|CC|AMP|VI|TAB|CAP|SUP|PUFF|DROP|QS|PI|SP|BAG|BOT|KIT|SET|TUBE|PACK)\s+([A-Z0-9]+)\s*$/i;
const ATT_LINE = /^([A-Z]{1,3}\d{3,5})$/i;        // attending code on its own line, e.g. MA1234
const PRE_HEAD = /^病歷號[:：]\s*(\d+)\s*(.*)$/;     // pre-admission entry: 病歷號 without bed/admission date
const HX_HEAD = /^(underlying(?:\s+(?:hx|disease|history))?|hx|u\/d|past\s+(?:medical\s+)?history|pmh|病史)\s*[:：]?\s*(.*)$/i;
const BULLET = /^[.\-•·*‧・]\s*/;
const EXAM_RE = /\b(CT|MRI|bone scan|PET|KUB|echo|sono|cystography|cystoscopy|IVP|RGP|renal scan|VCUG|uroflow)\b/i;
const CULTURE_RE = /\b(U\/C|B\/C|Sp\/C|W\/C|Pus\/C)\s*[:：]\s*([^,;，；]+)/gi;

function cleanMed(s){
  s = s.replace(/^\[[^\]]*\]/, '');
  const w = s.match(/^自備藥口服\s*[\(（](.*)[\)）]\s*$/); if(w) s = w[1];
  s = s.replace(/[\(（]自備藥[\)）]/g, '');
  let prev;
  do { prev = s; s = s.replace(/(.)\s*[\(（][^()（）]*[\)）]/g, '$1'); } while(s !== prev);
  s = s.replace(/\/(prefilled syringe|tab|cap|vial|amp|bot|bag|sachet|syringe|dose|pc)\b/gi, '');
  s = s.replace(/,\s*\d+\s*dose\b/gi, '').replace(/\binj\b\.?/gi, '');
  s = s.replace(/^[\(（](.*)[\)）]$/, '$1');
  s = s.replace(/,\s*\d{1,2}:\d{2}\b/g, '').replace(/\s*"[^"]*"?/g, '');
  const dup = s.match(/^([A-Za-z]+)\s*,\s*(.*)$/); // "Alprazolam , Alprazolam Tablets 0.5mg"
  if(dup && dup[2].toLowerCase().startsWith(dup[1].toLowerCase())) s = dup[2].replace(/\s+Tablets?\b/i, '');
  return s.replace(/\s+/g,' ').replace(/[\s,]+$/,'').trim();
}
const isAbx = raw => (ABX_RE.test(raw) || /brosym|cefoperazone/i.test(raw)) && !/\boph\b|eye|oint|cream|gel/i.test(raw);
const abxKey = n => n.split(/[\s(]/)[0].toLowerCase();
function fmtDose(n,u){ u = u.toUpperCase(); return u === 'PC' ? n : n + u.toLowerCase(); }
function findAnti(text){
  const out = [];
  for(const [name, re] of ANTI){
    if(!re.test(text)) continue;
    const src = `(?:${re.source})`;
    const near = text.match(new RegExp(src + '[^\\n]*?停\\s*(\\d+)\\s*天', 'i')) || text.match(new RegExp(src + '[^\\n]*?(?:hold|stop)\\s*(\\d+)\\s*d', 'i'));
    out.push({drug:name, holdDays: near && near[1] ? +near[1] : null});
  }
  return out;
}
// "Chest CT 11/2 10am, bone scan 11/3 13:00" -> one exam per piece, keeping the text as typed.
function parseExams(l, ref){
  return l.split(/[,，;；]/).map(s => s.trim()).filter(s => s && EXAM_RE.test(s)).map(text => {
    const m = text.match(/(\d{1,2})\/(\d{1,2})/);
    return {id:uid(), text, date: m ? mdToYmd(m[1], m[2], ref) : null};
  });
}
function parseCultures(l){
  const out = []; let m; CULTURE_RE.lastIndex = 0;
  while((m = CULTURE_RE.exec(l))) out.push({site:m[1].replace(/^(.)(.*)$/, (a,b,c) => b.toUpperCase() + c), org:m[2].trim()});
  return out;
}
function parseCycle(s, ref){
  const m = String(s||'').match(/\bC(\d+)\s*D(\d+)\b/i);
  return m ? {c:+m[1], d1:addDays(ref, -(m[2]-1))} : null;
}

// Free-text lines typed under a patient: dx, sex, Hx block, iPSA/PV/MRI, exams, cultures, notes.
// Offline fallback; with an API key Claude sorts the text instead (organizeNotes in index.html).
const HIS_MARK = /^\s*(course and treatment|active problems?|\[\s*underlying|underlying disease|plan\s*[:：]|[AＡPＰ]\s*[:：]|assessment|ph\s*[:：]|＜chronic)/im;
const ROUTINE = /monitor (the )?vital|record i\/o|check lab|measurable goal|follow up (lab|ekg|cxr|chest x-ray)/i;
// HIS-copied progress notes (Course and treatment / Active problem / [ Underlying disease ] / SOAP / Plan).
// Offline fallback only — Claude produces the real summary.
function parseHisNote(rawLines, ref){
  const o = {full:true, dx:'', hx:[], course:[], plan:[], anti:findAnti(rawLines.join('\n'))};
  const dxLines = [];
  let sec = 'course';
  const add = (arr, l) => { l = l.replace(BULLET, '').trim(); if(l) arr.push(l); };
  for(const raw of rawLines){
    const l = raw.trim(); if(!l) continue;
    let m;
    if(/^course and treatment/i.test(l)){ sec = 'course'; continue; }
    if((m = l.match(/^(active problems?|assessment|[AＡ])\s*[:：]?\s*(.*)$/i)) && /^(active|assess|[AＡ]\s*[:：])/i.test(l)){ sec = 'dx'; if(m[2]) add(dxLines, m[2]); continue; }
    if(/^(\[\s*underlying[^\]]*\]|underlying disease|ph\s*[:：]|＜chronic problems＞)/i.test(l)){ sec = 'hx'; const r = l.replace(/^(\[[^\]]*\]|underlying disease\s*[:：]?|ph\s*[:：]|＜chronic problems＞)/i, '').trim(); if(r) add(o.hx, r); continue; }
    if(/^(plan|[PＰ])\s*[:：]/i.test(l)){ sec = 'plan'; continue; }
    if(/^[SO]\s*[:：]/.test(l)){ sec = 'skip'; continue; }
    if(sec === 'skip') continue;
    if(sec === 'course'){
      if((m = l.match(/^(\d{1,2})\/(\d{1,2})\s*(.*)$/))) o.course.push({d:mdToYmd(m[1], m[2], ref), t:m[3].trim()});
      else if(o.course.length && /^\s{2,}/.test(raw)) o.course[o.course.length-1].t += '；' + l;
      continue;
    }
    if(sec === 'dx'){ if(/^[-]?\s*s\/p/i.test(l) && dxLines.length) dxLines[dxLines.length-1] += ' ' + l.replace(/^-\s*/, ''); else add(dxLines, l); continue; }
    if(sec === 'hx'){ if(/^[-]?\s*s\/p/i.test(l) && o.hx.length) o.hx[o.hx.length-1] += ', ' + l.replace(/^-\s*/, ''); else add(o.hx, l); continue; }
    if(sec === 'plan' && !ROUTINE.test(l)) add(o.plan, l);
  }
  o.course = o.course.filter(c => !ROUTINE.test(c.t) || c.t.length > 40);
  o.dx = dxLines.slice(0, 4).join('\n');
  o.short = (dxLines[0] || '').replace(/\s+/g, ' ').slice(0, 40);
  if(!o.dx) delete o.dx;
  if(!o.short) delete o.short;
  // "arrange 3D laparoscopic ... on 12/03" / "on 2026/12/02" in the plan, or "2026/11/25 s/p" in the dx
  for(const l of [...o.plan, ...dxLines]){
    let m;
    if(!/arrange|op\b|s\/p|ectomy|resection/i.test(l)) continue;
    if((m = l.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/)) && /ectomy|resection|plasty|OP\b/i.test(l) && Math.abs(dayDiff(`${m[1]}-${pad(m[2])}-${pad(m[3])}`, ref)) <= 60){ o.opDate = `${m[1]}-${pad(m[2])}-${pad(m[3])}`; break; }
    if((m = l.match(/\bon\s+(\d{1,2})\/(\d{1,2})\b/i)) && /ectomy|resection|plasty|OP\b/i.test(l)){ o.opDate = mdToYmd(m[1], m[2], ref); break; }
  }
  return o;
}

function parseNotes(rawLines, ref){
  if(HIS_MARK.test(rawLines.join('\n'))) return parseHisNote(rawLines, ref);
  const o = {}; const extra = []; const hx = []; const exams = []; const cultures = [];
  let inHx = false;
  for(const raw of rawLines){
    let l = raw.trim(); if(!l) continue;
    const indented = /^\s{2,}/.test(raw);
    let m;
    if((m = l.match(/^(\d{1,3})\s*([MF])\b[,，\s]*/))){ o.sex = m[2]; l = l.slice(m[0].length).trim(); if(!l) continue; }
    else if((m = l.match(/^([MF])\s*(?:[,，]|$)\s*/))){ o.sex = m[1]; l = l.slice(m[0].length).trim(); if(!l) continue; }
    if((m = l.match(HX_HEAD))){ inHx = true; if(m[2]) hx.push(...m[2].split(/[;；]/).map(s => s.replace(BULLET,'').trim()).filter(Boolean)); continue; }
    if(inHx && BULLET.test(l)){ hx.push(l.replace(BULLET,'')); continue; }
    if(inHx && indented && hx.length){ hx[hx.length-1] += ' ' + l; continue; }
    inHx = false;
    const cs = parseCultures(l); if(cs.length){ cultures.push(...cs); continue; }
    let used = false;
    if((m = l.match(/\bi?PSA\s*[:：=]?\s*([\d.]+)/i))){ o.ipsa = m[1]; used = true; }
    if((m = l.match(/\b(?:PV|prostate volume)\s*[:：=]?\s*([\d.]+)/i))){ o.pv = m[1]; used = true; }
    if((m = l.match(/\bMRI\s*[:：]\s*([^,，;；]+)/i))){ o.mri = m[1].trim(); used = true; }
    if(used) continue;
    if(!o.dx){
      let dx = stripHash(l);
      if((m = dx.match(/\bPOD\s*#?\s*(\d+)\b/i))){ o.opDate = addDays(ref, -m[1]); dx = dx.replace(m[0], ''); }
      else if((m = dx.match(/(?:\bOP|手術)\s*[:：]?\s*(\d{1,2})\/(\d{1,2})|(\d{1,2})\/(\d{1,2})\s*(?:OP\b|手術)/i))){
        o.opDate = mdToYmd(m[1]||m[3], m[2]||m[4], ref); dx = dx.replace(m[0], '');
      }
      dx = dx.replace(/\s+/g,' ').replace(/[\s,;]+$/,'').trim();
      const parts = dx.split(/\s*\|\s*/);          // "RAPN | Robotic Lt' partial Nx" = list name | full dx
      if(parts.length > 1){ o.short = parts[0]; o.dx = parts.slice(1).join(' | '); } else o.dx = dx;
      continue;
    }
    if(EXAM_RE.test(l) && /\d{1,2}\/\d{1,2}/.test(l)){ exams.push(...parseExams(l, ref)); continue; }
    if(ANTI.some(([, re]) => re.test(l))){ hx.push(l); continue; }   // "CAD under Aspirin" belongs with Hx
    extra.push(l);
  }
  if(hx.length) o.hx = hx;
  if(exams.length) o.exams = exams;
  if(cultures.length) o.cultures = cultures;
  if(extra.length) o.note = extra.join('\n');
  o.anti = findAnti(rawLines.join('\n'));
  const cyc = parseCycle(o.short || o.dx, ref); if(cyc) o.cycle = cyc;
  return o;
}

// A med line the MED regex missed (odd unit/frequency), but not a dated course line or a bullet.
const MED_HINT = /\/(tab|vial|amp|bot|bag|cap|tube|syringe|pc|dose|pack|sachet|kit)\b|^自備藥口服|^\[到期\]/i;
const NOTE_START = /^(\d{1,2}\/\d{1,2}|\d{4}\/\d{1,2}|[.\-•·*‧・]|[A-Za-zＡ-Ｚ]{1,2}\s*[:：]|\[(?!到期)|＜|<)/;
const looksLikeMed = l => MED_HINT.test(l) && !NOTE_START.test(l);
const MED_CONT = /^(.+?)\s+([\d.\/]+)\s*(PC|ML|MG|UN|IU|U|G|MCG|AMP|VI|BAG|BOT)\s*$/i;

// opts.att: attending for a paste without code lines (e.g. taken from the file name "MA4770 Patient list.txt")
// opts.icu (ICU app): also keep each med's original text (raw) and the [到期] mark (exp).
function parseTeamPro(text, opts){
  const pts = [], pres = [], bad = [], atts = [];
  let cur = null, att = ((opts && opts.att) || '').toUpperCase();
  if(att) atts.push(att);
  const t = today();
  for(const raw0 of String(text).split(/\r?\n/)){
    const raw = raw0.replace(/ /g,' ');
    const line = raw.trim();
    if(!line) continue;
    const a = line.match(ATT_LINE);
    if(a){ att = a[1].toUpperCase(); if(!atts.includes(att)) atts.push(att); cur = null; continue; }
    const h = line.match(HEAD);
    if(h){
      cur = {mrn:h[1], name:h[2], age:+h[3], bed:h[4], adm:`${h[5]}-${pad(h[6])}-${pad(h[7])}`, att, notes:[], meds:[]};
      pts.push(cur); continue;
    }
    const pre = line.match(PRE_HEAD);
    if(pre){
      const rest = pre[2], nm = rest.match(/姓名[:：]\s*(\S+)/), dt = rest.match(/(\d{1,2})\/(\d{1,2})/);
      cur = {mrn:pre[1], name:nm ? nm[1] : '', admDate:dt ? mdToYmd(dt[1], dt[2], t) : '', att, notes:[], meds:null};
      pres.push(cur); continue;
    }
    if(!cur){ bad.push(line); continue; }
    if(cur.meds === null){ cur.notes.push(raw); continue; }
    // Notes may come before the meds (typed in TeamPro) or after them (copied from HIS); once notes
    // follow the meds, only an unmistakable med line counts as a med.
    const m = NOTE_START.test(line) ? null : line.match(MED);
    // ICU: a continuous drip often has an amount but no frequency ("Norepinephrine … 4PC").
    const cont = !m && opts && opts.icu && !NOTE_START.test(line) ? line.match(MED_CONT) : null;
    const isMed = cur.tail ? !!((m || cont) && MED_HINT.test(line)) : !!m || !!cont || (cur.meds.length > 0 && looksLikeMed(line));
    if(!isMed){ cur.notes.push(raw); if(cur.meds.length) cur.tail = true; continue; }
    const name = m ? m[1] : cont ? cont[1] : line;
    const med = {n:cleanMed(name), d:m?fmtDose(m[2],m[3]):cont?fmtDose(cont[2],cont[3]):'', f:m?m[4].toUpperCase():cont?'CONT':'', own:/自備藥/.test(name), abx:isAbx(name)};
    if(opts && opts.icu){ med.raw = name.trim(); med.exp = /^\[到期\]/.test(name.trim()); }
    cur.meds.push(med);
  }
  for(const q of [...pts, ...pres]){ delete q.tail; q.info = parseNotes(q.notes, t); }
  return {pts, pres, bad, atts};
}
const noteText = q => q.notes.join('\n').replace(/^\s*\n|\n\s*$/g, '').trim();
// Attending code in a file name: "MA4770 Patient list .txt" -> MA4770
const attFromName = name => { const m = String(name||'').match(/\b([A-Z]{1,3}\d{3,5})\b/i); return m ? m[1].toUpperCase() : ''; };
// Small stable hash, to skip re-summarising notes that haven't changed since the last import.
function hashStr(s){ let h = 5381; s = String(s||''); for(let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + ':' + s.length; }

// Fields the user edited by hand are "locked": later imports don't overwrite them.
const LOCKABLE = ['short','dx','opDate','hx','preEval','course','plan'];
const firstLine = s => String(s||'').split('\n')[0].trim();
const isCultureText = s => /\/C\b|culture|培養/i.test(s);
// info.full = a complete summary of the current notes (Claude or the HIS fallback): course, plan,
// flags and pending are replaced as a whole, and the previously imported exams/cultures with them.
function applyInfo(p, info){
  const lk = k => (p.locked || []).includes(k);
  for(const k of ['opDate','ipsa','pv','mri','sex']) if(has(info[k]) && !lk(k)) p[k] = info[k];
  if(has(info.dx) && !lk('dx')) p.dx = info.dx;
  if((has(info.short) || has(info.dx)) && !lk('short')) p.short = info.short || firstLine(info.dx);
  if(has(info.note)) p.note = [p.note, info.note].filter(Boolean).filter((v,i,a) => a.indexOf(v) === i).join('\n');
  if(info.hx && info.hx.length && !lk('hx')) p.hx = info.hx.join('\n');
  if(info.anti && info.anti.length) p.anti = info.anti;
  if(info.cycle) p.cycle = info.cycle;
  if(info.full){
    if(!lk('preEval')) p.preEval = info.preEval || '';
    if(!lk('course')) p.course = info.course || [];
    if(!lk('plan')) p.plan = info.plan || [];
    p.flags = info.flags || [];
    p.pending = info.pending || [];
    p.inferred = !!info.inferred && !lk('dx');
  } else {
    if(has(info.preEval) && !lk('preEval')) p.preEval = info.preEval;
    if(info.course && info.course.length && !lk('course')) p.course = info.course;
    if(info.plan && info.plan.length && !lk('plan')) p.plan = info.plan;
  }
  // labs written in the course fill only values not already entered
  for(const [date, vals] of Object.entries(info.labs || {})){
    const rec = p.labs[date] = p.labs[date] || {};
    for(const [k, v] of Object.entries(vals)) if(has(v) && !has(rec[k])) rec[k] = v;
    if(!Object.keys(rec).length) delete p.labs[date];
  }
  const st = p.status = {...emptyStatus(), ...(p.status || {})};
  applyNext(p, today());   // orders whose day has come count as set in the app
  // diet / IVF from the notes, unless set by an order in the app
  if(has(info.diet) && (!st.diet || st.diet.src === 'import')) st.diet = {v:info.diet, since:null, src:'import'};
  if(has(info.ivf) && (!st.ivf || st.ivf.src === 'import')) st.ivf = {v:info.ivf, since:null, src:'import'};
  if(info.full){
    st.exams = st.exams.filter(e => e.src !== 'import');
    st.cultures = st.cultures.filter(c => c.src !== 'import');
  }
  const src = info.full ? {src:'import'} : {};
  for(const e of info.exams || []) if(!st.exams.some(x => x.text === e.text)) st.exams.push({...e, id:e.id || uid(), ...src});
  for(const c of info.cultures || []) if(!st.cultures.some(x => x.site === c.site && x.org === c.org)) st.cultures.push({...c, ...src});
}
// Lock the fields whose value the user changed; clearing a field unlocks it.
function lockEdited(p, before){
  const set = new Set(p.locked || []);
  for(const k of LOCKABLE){
    const a = JSON.stringify(before[k] ?? ''), b = JSON.stringify(p[k] ?? '');
    if(a === b) continue;
    const empty = !has(p[k]) || (Array.isArray(p[k]) && !p[k].length);
    if(empty) set.delete(k); else set.add(k);
  }
  p.locked = [...set];
  if(set.has('dx')) p.inferred = false;
}
// Course lines typed as "11/12 septic shock → CVC" <-> [{d, t}]
function courseToText(list){ return (list || []).map(c => (c.d ? md(c.d) + ' ' : '') + c.t).join('\n'); }
function textToCourse(text, ref){
  return String(text||'').split('\n').map(s => s.trim()).filter(Boolean).map(l => {
    const m = l.match(/^(\d{1,2})\/(\d{1,2})\s+(.*)$/);
    return m ? {d:mdToYmd(m[1], m[2], ref), t:m[3].trim()} : {d:null, t:l};
  });
}
const pendingCultures = p => (p.pending || []).filter(isCultureText);

function diffMeds(a, b){
  const group = list => { const g = new Map(); for(const m of list){ const k = m.n.toLowerCase(); g.set(k, [...(g.get(k)||[]), `${m.d} ${m.f}`].sort()); } return g; };
  const A = group(a), B = group(b);
  const added = [], changed = [], stopped = [];
  for(const [k,v] of B){ if(!A.has(k)) added.push(k); else if(A.get(k).join('|') !== v.join('|')) changed.push(k); }
  for(const m of a){ const k = m.n.toLowerCase(); if(!B.has(k) && !stopped.some(x => x.n.toLowerCase() === k)) stopped.push(m); }
  return {added, changed, stopped};
}
const medDiffCount = p => { const d = p.medDiff; return d ? d.added.length + d.changed.length + d.stopped.length : 0; };

// ---------- import ----------
// A previously discharged patient showing up with a new admission date.
const isReadmit = (p, q) => !!(p && p.adm && p.dischargedOn && p.adm !== q.adm);
function archiveStay(p){
  p.history = p.history || [];
  p.history.unshift({adm:p.adm, dischargedOn:p.dischargedOn || '', dx:p.short || p.dx || '', opDate:p.opDate || ''});
  Object.assign(p, {adm:'', dischargedOn:null, dx:'', short:'', opDate:'', cycle:null, todos:[], io:{}, abx:{}, abxManual:{}, meds:[], medsPrev:null,
    medDiff:null, medsDate:null, bed:'', prevBed:'', anti:null, mbd:null, surgId:null, status:emptyStatus(),
    course:[], plan:[], flags:[], pending:[], locked:[], preEval:'', inferred:false, noteHash:null, follow:[], antiSeen:{}, autoOff:{}, noIO:false});
}
function planImport(parsed){
  const mrns = new Set(parsed.pts.map(p => p.mrn));
  // TeamPro paste = all of my current patients: anyone admitted but not on it has been discharged (any attending).
  // Pre-admissions and patients added by hand without an MRN are left alone; the import screen lets you untick any.
  const missing = Object.values(S.patients).filter(p => admittedNow(p) && !mrns.has(p.mrn) && !p.mrn.startsWith('tmp-'));
  // manually added patients without MRN that look like one of the imported patients
  const merges = [];
  for(const q of parsed.pts){
    if(S.patients[q.mrn]) continue;
    const tmp = Object.values(S.patients).find(p => p.mrn.startsWith('tmp-') && admittedNow(p) && ((p.name && p.name === q.name) || (p.bed && bedShort(p.bed) === bedShort(q.bed))));
    if(tmp && !merges.some(m => m.tmp === tmp.mrn)) merges.push({tmp:tmp.mrn, mrn:q.mrn, name:q.name, tmpName:tmp.name, tmpBed:tmp.bed});
  }
  return {
    newOnes: parsed.pts.filter(q => !S.patients[q.mrn] || isPending(S.patients[q.mrn])),
    readmits: parsed.pts.filter(q => isReadmit(S.patients[q.mrn], q)),
    moved: parsed.pts.filter(q => { const p = S.patients[q.mrn]; return p && admittedNow(p) && p.bed && p.bed !== q.bed; }),
    withInfo: parsed.pts.filter(q => q.info.dx),
    surgeries: parsed.pts.filter(q => findSurgeryFor(q.mrn, q.adm)),
    missing, merges
  };
}
function applyImport(parsed, dischargeMrns, mergePairs){
  const t = today();
  for(const q of [...parsed.pts, ...parsed.pres]) if(q.att && !S.attendings.includes(q.att)) S.attendings.push(q.att);
  for(const {tmp, mrn} of mergePairs || []){
    const old = S.patients[tmp]; if(!old || S.patients[mrn]) continue;
    S.patients[mrn] = {...old, mrn}; delete S.patients[tmp];
  }
  for(const q of parsed.pres){
    const p = S.patients[q.mrn] || (S.patients[q.mrn] = newPatient(q.mrn));
    if(admittedNow(p)){ applyInfo(p, q.info); continue; }
    if(p.adm) archiveStay(p);
    Object.assign(p, {planned:true, plannedAdm:q.admDate || p.plannedAdm || t, name:q.name || p.name || '', attending:q.att || p.attending || ''});
    applyInfo(p, q.info);
  }
  for(const q of parsed.pts){
    let p = S.patients[q.mrn];
    if(!p) p = S.patients[q.mrn] = newPatient(q.mrn);
    if(isReadmit(p, q)) archiveStay(p);
    if(p.bed && p.bed !== q.bed && admittedNow(p)){ p.prevBed = p.bed; p.bedChangedOn = t; }
    Object.assign(p, {name:q.name, age:q.age, bed:q.bed, adm:q.adm, attending:q.att || p.attending || '', planned:false, plannedAdm:null, dischargedOn:null, lastSeen:t});
    applyInfo(p, q.info);
    if(q.noteHash) p.noteHash = q.noteHash;
    linkSurgery(p);
    if(p.medsDate !== t){ if(p.medsDate) p.medsPrev = p.meds; p.medsDate = t; }
    p.meds = q.meds;
    p.medDiff = p.medsPrev ? diffMeds(p.medsPrev, p.meds) : null;
    // antibiotic day counting: first import assumes started on admission
    const seen = new Set();
    p.abx = p.abx || {};
    for(const m of p.meds) if(m.abx){
      const k = abxKey(m.n); seen.add(k);
      if(!p.abx[k]) p.abx[k] = p.medsPrev ? t : (p.adm || t);
    }
    for(const k of Object.keys(p.abx)) if(!seen.has(k)) delete p.abx[k];
  }
  for(const mrn of dischargeMrns){ const p = S.patients[mrn]; if(p) p.dischargedOn = t; }
}
// Each section adds info to a patient already on today's list. A section starts with a bed number ("3F21A Hx: DM")
// or with a TeamPro patient line ("病歷號:6012345 姓名:… 年齡:74  S10F1010B 入院日期:…"), which is matched by 病歷號.
const SUPP_BED = /^([A-Z]?\d{1,2}[FG]\d{2,4}[A-Z]?)\s*[:：]?\s*(.*)$/i;
function parseSupplement(text){
  const groups = []; let cur = null;
  for(const raw of String(text).split(/\r?\n/)){
    const line = raw.trim();
    const tp = line.match(/病歷號\s*[:：]?\s*(\d{4,})/);
    if(tp){ const b = line.match(/\b([A-Z]?\d{1,2}[FG]\d{2,4}[A-Z]?)\b/i);
      cur = {bed:b ? b[1].toUpperCase() : '', mrn:tp[1], lines:[]}; groups.push(cur); continue; }
    const m = line.match(SUPP_BED);
    if(m){ cur = {bed:m[1].toUpperCase(), lines:m[2] ? [m[2]] : []}; groups.push(cur); continue; }
    if(cur) cur.lines.push(raw);
  }
  const pts = patientsOn(today(), '');
  const sameBed = (p, g) => g.bed && (bedShort(p.bed).toUpperCase() === bedShort(g.bed).toUpperCase() || String(p.bed).toUpperCase() === g.bed);
  return groups.map(g => ({...g, patient: (g.mrn && pts.find(p => p.mrn === g.mrn)) || pts.find(p => sameBed(p, g)) || null}));
}

// ---------- current status & orders ----------
// Each structured order updates the patient's status and returns the order text.
function applyOrder(p, kind, data, d){
  const st = p.status = p.status || emptyStatus();
  let t = '';
  switch(kind){
    case 'diet': {
      const prev = st.diet && st.diet.v;
      queueNext(st, {kind:'diet', v:data.v}, d);
      t = prev && prev !== data.v ? `${prev} → ${data.v}` : data.v; break;
    }
    case 'ivf': {
      const prev = ivfPlanned(st), v = !data.v || data.v === 'DC' ? null : data.v;
      queueNext(st, {kind:'ivf', v}, d);
      t = ivfOrderText(prev, v); break;
    }
    case 'lab': t = data.rep ? `${data.set} ${data.label}` : `${data.set} on ${data.label} (${md(data.due)})`; break;
    case 'exam': {   // 「2D echo、Thallium」 is two exams: each gets its own Kardex date
      for(const x of splitExams(data.text)) st.exams.push({id:uid(), text:x, date:data.date || null, time:data.time || null});
      t = 'Arrange ' + data.text + (data.date ? `（${wdate(data.date, data.time)}）` : ''); break;
    }
    case 'tubeOut': queueNext(st, {kind:'tubeOut', name:data.name}, d); t = `remove ${data.name}`; break;
    case 'tubeIn': queueNext(st, {kind:'tubeIn', name:data.name}, d); t = `on ${data.name}`; break;
    case 'drugAdd': t = `Add ${data.name}${data.self ? '（自費）' : ''}`; break;
    case 'drugDC': t = `DC ${data.name}`; break;
    case 'consult': t = `Consult ${data.dept}`; break;
    case 'mbd': p.mbd = data.date; p.mbdLabel = data.label || null; p.mbdOn = d; t = `MBD ${md(data.date)}${data.label ? `（${data.label}）` : ''}`; break;
    case 'rtc': p.rtc = data.date; t = `RTC ${md(data.date)}（${wd(data.date)}）${data.slot || ''}`; break;
    default: t = data.text || '';
  }
  return t;
}
// "CT Chest+Abdomen +C [急] [自費] 12/3", "CXR, KUB", "2D echo, 肺功能"
function imageText(o){
  const c = IMAGE_CATS.find(x => x.k === o.cat); if(!c) return '';
  const label = it => (c.items.find(x => x[0] === it) || [])[1] || it;
  const picked = c.items.map(x => x[0]).filter(it => (o.items || []).includes(it));
  const other = String(o.other || '').trim();
  let name;
  if(c.contrast) name = picked.length ? `${c.k} ${picked.join('+')}` : '';
  else name = [...picked.map(label), other].filter(Boolean).join(', ');
  if(!name) return '';
  if(c.contrast && o.contrast) name += o.contrast === '+' ? ' +C' : ' -C';
  return [name, o.urgent ? '[急]' : '', o.self ? '[自費]' : ''].filter(Boolean).join(' ');
}
// Exam schedule shown in Current status until the exam is done: "12/2（三）08:00", or "今天 08:00".
function examWhen(e, d, p){
  const k = p ? examState(p, e, d).k : null;
  if(k === 'done') return '有結果'; if(k === 'seen') return '已追'; if(k === 'report') return `${wdate(e.date)} 已做 · 追報告`;
  if(!e.date) return '待排';
  const tm = e.time ? ' ' + e.time : '';
  return e.date === d ? '今天' + tm : e.date === addDays(d, 1) ? `明天 ${wdate(e.date, e.time)}` : wdate(e.date, e.time);
}
// 晨間查房 Kardex: one line per exam in its state — {t, cls: 'al' needs doing today | 'ok' | '', act: 'date' | 'res' | ''}
function examLine(p, e, d){
  const s = examState(p, e, d), w = wdate(e.date, e.time);
  if(s.k === 'wait') return {t:`⏰ ${e.text} 待排`, cls:'al', act:'date'};
  if(s.k === 'set') return {t:`${e.text} ${e.date === addDays(d, 1) ? '明天 ' : ''}${w}`, cls:'', act:'date'};
  if(s.k === 'today') return {t:`⏰ 今天${e.time ? ' ' + e.time : ''} ${e.text}`, cls:'al', act:'res'};
  if(s.k === 'report') return {t:`⏰ 追 ${e.text} 報告（${wdate(e.date)} 已做）`, cls:'al', act:'done'};
  if(s.k === 'seen') return {t:`✓ ${e.text}（${wdate(e.date)}）已追`, cls:'ok', act:''};
  return {t:`✓ ${e.text}${e.date ? `（${wdate(e.date)}）` : ''}：${s.r.t}`, cls:'ok', act:''};
}
// "0800" / "800" / "8:00" -> "08:00"; anything else -> null
function normTime(v){
  const m = String(v || '').trim().match(/^(\d{1,2})[:：]?(\d{2})$/); if(!m) return null;
  const h = +m[1], mi = +m[2]; return h < 24 && mi < 60 ? `${pad(h)}:${pad(mi)}` : null;
}
// ---------- IVF: several at once, "LR 60 + B-fluid 40" ----------
const ivfLines = v => String(v || '').split(/\s*\+\s*/).map(x => x.trim()).filter(Boolean);
const ivfParse = l => { const m = l.match(/^(.*?)\s*(\d+)$/); return m ? {type:m[1], rate:+m[2]} : {type:l, rate:null}; };
// put: add a line, or change the rate of the same type; dc: stop one type. Keep open / On lock replace everything.
function ivfEdit(v, op){
  let ls = ivfLines(v).filter(l => !IVF_SPECIAL.includes(l));
  if(op.put){
    if(IVF_SPECIAL.includes(op.put)) return op.put;
    const t = ivfParse(op.put).type, i = ls.findIndex(l => ivfParse(l).type === t);
    if(i >= 0) ls[i] = op.put; else ls.push(op.put);
  }
  if(op.dc) ls = ivfLines(v).filter(l => ivfParse(l).type !== op.dc && l !== op.dc);
  return ls.length ? ls.join(' + ') : null;
}
// What tomorrow looks like: a queued IVF order, else today's IVF. New orders build on this.
function ivfPlanned(st){ const x = nextOf(st || {}, 'ivf'); return x ? x.v : (st && st.ivf ? st.ivf.v : null); }
function ivfOrderText(prev, next){
  if(!next) return prev ? `DC IVF (${prev})` : 'DC IVF';
  const a = ivfLines(prev), b = ivfLines(next);
  if(a.length <= 1 && b.length === 1){
    const pm = a[0] && ivfParse(a[0]), nm = ivfParse(b[0]);
    return 'IVF ' + (pm && pm.rate && nm.rate && pm.type === nm.type ? `${a[0]} → ${nm.rate}` : a[0] ? `${a[0]} → ${b[0]}` : b[0]);
  }
  const ta = a.map(ivfParse), tb = b.map(ivfParse), parts = [];
  for(const x of ta) if(!tb.some(y => y.type === x.type)) parts.push(`DC ${x.type}`);
  for(const y of tb){ const x = ta.find(z => z.type === y.type);
    if(!x) parts.push(`IVF ${y.type}${y.rate ? ' ' + y.rate : ''}`);
    else if(x.rate !== y.rate) parts.push(`IVF ${x.type} ${x.rate ?? ''} → ${y.rate ?? ''}`.replace(/\s+/g, ' ')); }
  return parts.join(', ') || 'IVF ' + next;
}
// NG feeding: "NG feeding D5W 40 mL/hr" or "NG feeding Milk 1500 kcal"
const NG_D5W = Array.from({length:20}, (_, i) => (i + 1) * 10);     // wheel: 10 … 200 mL/hr
const NG_MILK = Array.from({length:15}, (_, i) => 600 + i * 100);   // wheel: 600 … 2000 kcal
const ngFeed = (kind, n) => kind === 'D5W' ? `NG feeding D5W ${n} mL/hr` : `NG feeding Milk ${n} kcal`;

// Diet / IVF / tube orders change Current status from the next day; today keeps what the patient is on.
function queueNext(st, item, d){
  st.next = (st.next || []).filter(x => !(x.kind === item.kind && (item.kind === 'diet' || item.kind === 'ivf' || x.name === item.name)));
  if(item.kind === 'tubeIn') st.next = st.next.filter(x => !(x.kind === 'tubeOut' && x.name === item.name));
  if(item.kind === 'tubeOut') st.next = st.next.filter(x => !(x.kind === 'tubeIn' && x.name === item.name));
  st.next.push({...item, from:addDays(d, 1)});
}
// Apply queued changes whose day has come. Returns true when something changed.
function applyNext(p, t){
  const st = p.status; if(!st || !(st.next || []).length) return false;
  const due = st.next.filter(x => x.from <= t); if(!due.length) return false;
  for(const x of due){
    if(x.kind === 'diet') st.diet = {v:x.v, since:x.from};
    if(x.kind === 'ivf') st.ivf = x.v ? {v:x.v, since:x.from} : null;
    if(x.kind === 'tubeIn' && !st.tubes.some(tb => tb.name === x.name)) st.tubes.push({name:x.name, since:x.from});
    if(x.kind === 'tubeOut') st.tubes = st.tubes.filter(tb => tb.name !== x.name);
  }
  st.next = st.next.filter(x => x.from > t);
  return true;
}
const nextOf = (st, kind, name) => (st.next || []).find(x => x.kind === kind && (!name || x.name === name));
// Post-op ambulation / flatus / stool for the current operation: {amb, flatus, stool} = date checked.
const POSTOP = [['amb','下床'],['flatus','排氣'],['stool','排便']];
function postopOf(p){ return p.postop && p.postop.op === p.opDate ? p.postop : {op:p.opDate}; }
function togglePostop(p, k, d){ const o = postopOf(p); o[k] = o[k] ? null : d; p.postop = o; }

// ---------- TPR (vital signs) ----------
// p.tpr = [{at:'YYYY-MM-DDTHH:MM', T, P, R, SBP, DBP}]
function mergeTPR(p, rows){
  const m = new Map((p.tpr || []).map(r => [r.at, r]));
  for(const r of rows) if(r.at) m.set(r.at, {...(m.get(r.at) || {}), ...Object.fromEntries(Object.entries(r).filter(([, v]) => v != null))});
  const keepFrom = addDays(today(), -14);
  p.tpr = [...m.values()].filter(r => r.at.slice(0, 10) >= keepFrom).sort((a, b) => a.at.localeCompare(b.at));
}
// The window rounds look at: from 07:00 the day before through day d (so last night's fever still shows).
const tprWindow = (p, d) => (p.tpr || []).filter(r => r.at >= addDays(d, -1) + 'T07:00' && r.at <= d + 'T23:59');
// The most abnormal reading of each: highest T, highest/lowest P, highest R, highest/lowest systolic BP.
function tprWorst(rows){
  const pick = (k, cmp) => rows.filter(r => r[k] != null).reduce((a, r) => !a || cmp(r[k], a[k]) ? r : a, null);
  return {T:pick('T', (x, y) => x > y), Pmax:pick('P', (x, y) => x > y), Pmin:pick('P', (x, y) => x < y), R:pick('R', (x, y) => x > y),
    BPmax:pick('SBP', (x, y) => x > y), BPmin:pick('SBP', (x, y) => x < y), last:rows[rows.length - 1] || null, n:rows.length};
}
// Lab photo answer {mrn, results:[{date, values:[{key, value, flag}]}]} -> one record per date: {date, WBC:…, high:[keys], low:[keys]}
// Lab items outside the 17 known ones (ANC, Seg, HbA1c …) are kept under their own name: a known name or alias maps to its key
const LAB_ALIAS = {hemoglobin:'Hb', hgb:'Hb', platelet:'Plt', platelets:'Plt', creatinine:'Crea', cr:'Crea', got:'AST', gpt:'ALT', 'alk-p':'ALKP', alp:'ALKP',
  'bil-t':'BilT', 'total bilirubin':'BilT', 't-bil':'BilT', 'd-bil':'BilD', 'direct bilirubin':'BilD', albumin:'Alb', lactate:'Lac', 'w.b.c':'WBC'};
function labKey(name){
  const n = String(name || '').replace(/\s+/g, ' ').replace(/\(b\)$/i, '').trim(); if(!n) return '';
  const lo = n.toLowerCase(), hit = LAB_KEYS.find(([k, l]) => k.toLowerCase() === lo || l.toLowerCase() === lo);
  return hit ? hit[0] : LAB_ALIAS[lo] || n;
}
const isKnownLab = k => LAB_KEYS.some(x => x[0] === k);

// ---- 唸 Lab: one line from iPhone dictation (or typed), e.g. 「W B C 7.2H B 10.1C R P 49B N 11Creating 0.76那136 +5.6」 ----
// Every number takes the words in front of it as its name. Dictation mangles the names but not the numbers, so names go through
// the table below (and through what the user taught the app: S.settings.labAlias); "BUN/Cr 22/0.89" fills both.
const SAY_NORM = s => String(s || '').toLowerCase().replace(/[\s.,，、:：;；=·'’"「」()（）的是]/g, '');
const SAY_ALIAS = {
  WBC:['wbc','白血球'], Hb:['hb','hgb','hemoglobin','血色素','hbg'], Plt:['plt','platelet','platelets','plate','plates','血小板'], CRP:['crp'],
  BUN:['bun','bn','bum','b u n'], Crea:['crea','cr','creating','creatine','creatinine','cre','肌酸酐','korea','clear'],
  Na:['na','那','納','鈉','娜','拿'], K:['k','+','加','鉀','凱','kay'],
  AST:['ast','st','got','est'], ALT:['alt','lt','gpt','all t','alte'], ALKP:['alkp','alp','acp','alk','alkalinephosphatase','akp','alkaline'],
  GGT:['ggt','gt','rgt','γgt'], Alb:['alb','albumin','album','liming','白蛋白','阿布'], INR:['inr'], Lac:['lac','lactate','乳酸'],
  Lipase:['lipase','lip','來ps'], Amylase:['amylase','amy'],
};
const SAY_TABLE = (() => { const m = {}; for(const [k, xs] of Object.entries(SAY_ALIAS)) for(const x of xs) m[SAY_NORM(x)] = k; return m; })();
// what a real value can be; outside this the number was probably misheard (Hb 101, K 56)
const SAY_RANGE = {WBC:[0.1,150], Hb:[2,25], Plt:[1,2000], CRP:[0,700], BUN:[1,300], Crea:[0.1,25], Na:[90,190], K:[1,10], AST:[1,30000], ALT:[1,30000],
  ALKP:[5,5000], GGT:[1,5000], BilT:[0.05,60], BilD:[0,40], Alb:[0.5,7], INR:[0.5,20], Lac:[0.1,30]};
function sayKey(raw, learned){
  const n = SAY_NORM(raw); if(!n) return null;
  if(learned && learned[n]) return learned[n];
  if(SAY_TABLE[n]) return SAY_TABLE[n];
  if(/ruby|rubin|bili|膽紅素|bil/.test(n)) return /direct|dared|^d|red|直接|dbil|bild|bil?d$/.test(n) ? 'BilD' : 'BilT';
  const k = labKey(raw.trim()); return isKnownLab(k) ? k : null;
}
function parseLabSpeech(text, learned){
  const s = String(text || ''), out = [], re = /\d+(?:\.\d+)?/g;
  let m, last = 0, pair = null;
  while((m = re.exec(s))){
    const raw = s.slice(last, m.index).replace(/^\s+|\s+$/g, ''), v = +m[0]; last = re.lastIndex;
    if(pair && /^\/?$/.test(raw)){ out.push({raw:pair.raw, k:pair.k2, v}); pair = null; continue; }   // second half of BUN/Cr 22/0.89
    pair = null;
    const sl = raw.match(/^(.+?)\s*\/\s*(.+)$/);
    if(sl){ const a = sayKey(sl[1], learned), b = sayKey(sl[2], learned); if(a && b){ out.push({raw, k:a, v}); pair = {raw, k2:b}; continue; } }
    out.push({raw, k:raw ? sayKey(raw, learned) : null, v});
  }
  for(const x of out){ const r = SAY_RANGE[x.k]; x.sus = !!(r && (x.v < r[0] || x.v > r[1])); }
  return out;
}
// 「ANC 800, Seg 85 H」 or one per line → [{k, v, f}]
function parseLabExtra(text){
  const out = [];
  for(const part of String(text || '').split(/[\n,，;；]+/)){
    const m = part.trim().match(/^(.+?)\s*[:：=]?\s*(-?\d+(?:\.\d+)?)\s*([HL])?$/i); if(!m) continue;
    const k = labKey(m[1]); if(k) out.push({k, v:+m[2], f:(m[3] || '').toUpperCase()});
  }
  return out;
}
const labExtraText = (rec, flags) => Object.keys(rec || {}).filter(k => !isKnownLab(k) && has(rec[k])).map(k => `${k} ${String(+(+rec[k]).toFixed(2))}${(flags || {})[k] === 'H' || (flags || {})[k] === 'L' ? ' ' + flags[k] : ''}`).join(', ');
function labFromAI(res){
  return {mrn:res.mrn, results:(res.results || []).map(r => {
    const o = {date:r.date, high:[], low:[]};
    for(const x of r.values || []){
      const k = labKey(x.key);
      if(!k || ['date','high','low'].includes(k) || typeof x.value !== 'number') continue;
      x.key = k; o[k] = x.value;
      if(x.flag === 'H') o.high.push(x.key); else if(x.flag === 'L') o.low.push(x.key);
    }
    return o;
  })};
}
// ---------- Vital sign: only abnormal readings are recorded ----------
// p.vit = [{id, at:'YYYY-MM-DDTHH:MM', T, HR, SpO2, O2, SBP, DBP, levo, levoDose, note}]
const VIT_BAD = {T:v => v > 37, HR:v => v > 100 || v < 50, SpO2:v => v < 92, SBP:v => v < 90 || v > 180};
const vitBad = (k, v) => has(v) && !!VIT_BAD[k] && VIT_BAD[k](+v);
function tprToVit(rows){
  const out = [];
  for(const r of rows || []){
    const e = {id:uid(), at:r.at};
    if(vitBad('T', r.T)) e.T = r.T;
    if(vitBad('HR', r.P)) e.HR = r.P;
    if(vitBad('SBP', r.SBP)){ e.SBP = r.SBP; e.DBP = r.DBP; }
    if(Object.keys(e).length > 2) out.push(e);
  }
  return out;
}
// same window as rounds look at: from 07:00 the day before through day d
const vitWindow = (p, d) => (p.vit || []).filter(e => e.at >= addDays(d, -1) + 'T07:00' && e.at <= d + 'T23:59');
const hasFever = (p, d) => vitWindow(p, d).some(e => vitBad('T', e.T));
// VS: shock or desaturation (low SBP, Levophed, SpO2 < 92); a fast pulse alone is not flagged
const hasVsAlert = (p, d) => vitWindow(p, d).some(e => (has(e.SBP) && +e.SBP < 90) || e.levo || vitBad('SpO2', e.SpO2));
// latest fever up to day d and how many days since: {T, at, day} (day 0 = fever today)
function lastFever(p, d){
  const f = (p.vit || []).filter(e => vitBad('T', e.T) && e.at.slice(0, 10) <= d).sort((a, b) => b.at.localeCompare(a.at))[0];
  return f ? {T:f.T, at:f.at, day:dayDiff(f.at.slice(0, 10), d)} : null;
}
// Norepinephrine / Levophed on the current med list -> the Levophed switch starts on
function levoFromMeds(p){
  const m = (p.meds || []).find(x => /norepinephrine|levophed/i.test(x.n));
  return m ? {on:true, dose:[m.d, m.f].filter(Boolean).join(' ')} : null;
}

// ---------- I/O merge from HIS photos ----------
// src 'chart' = 生命徵象圖表 (攝入/排出 by category and shift), 'detail' = 攝入排出細項 (named items, one shift per photo).
// When a day has chart rows they are the source of the totals; detail drains are shown on their own rows.
const DRAIN_RE = /VB|JP|drain|pigtail|hemovac|引流|PCN|cystostomy|nephrostomy|NG\b|T.?tube|PTCD|PTGBD|ENBD|chest tube|penrose/i;
function mergeIO(p, days, src){
  p.io = p.io || {};
  for(const day of days){
    if(!day.date || !(day.items || []).length) continue;
    const rec = p.io[day.date] = p.io[day.date] || {items:[]};
    const hasChart = rec.items.some(i => i.src === 'chart') || src === 'chart';
    for(const raw of day.items){
      const it = {name:String(raw.name || '').trim(), cat:raw.cat || raw.category || guessCat(raw.name), src};
      if(!it.name) continue;
      if(src === 'detail' && hasChart && !DRAIN_RE.test(it.name) && it.cat !== 'vb') continue;   // already in the chart totals
      const cur = rec.items.find(i => i.name === it.name && ((i.src || 'manual') === 'chart') === (src === 'chart'));
      const vals = {}; for(const k of ['d','e','n','total']) if(raw[k] != null && raw[k] !== '') vals[k] = +raw[k];
      if(cur) Object.assign(cur, vals, {src}); else rec.items.push({...it, ...vals});
    }
    if(src === 'chart') rec.items = rec.items.filter(i => i.src === 'chart' || DRAIN_RE.test(i.name) || i.cat === 'vb');
  }
}
// In / Out / balance per shift and total. With chart rows present only they count (drains are inside 其他排出).
function ioTotals(p, date){
  const rec = p.io && p.io[date]; if(!rec) return null;
  const chart = rec.items.some(i => i.src === 'chart');
  const items = chart ? rec.items.filter(i => i.src === 'chart') : rec.items;
  const add = (o, it) => { for(const k of ['d','e','n']) if(has(it[k])) o[k] = (o[k] || 0) + +it[k]; const t = ioTotal(it); if(t != null) o.total = (o.total || 0) + t; };
  const inn = {}, out = {};
  for(const it of items) add(it.cat === 'intake' ? inn : out, it);
  const bal = {}; for(const k of ['d','e','n','total']) if(has(inn[k]) || has(out[k])) bal[k] = (inn[k] || 0) - (out[k] || 0);
  return {in:inn, out, bal, chart};
}

// I/O records what IVF does not already say: 飲食 (oral), U/O, each drain, and the day's Positive/Negative (typed from HIS,
// since IV volume is not entered here). Order: 飲食, U/O, drains on the patient now, drains from the last recorded day, the rest.
const IO_BASE = [['飲食','intake'],['水','intake'],['U/O','urine']];
const IO_ALIAS = {'飲食':['Diet','口服','PO','oral'], '水':['Water','飲水','喝水'], 'U/O':['小便','Urine','尿量','UO','Foley']};
const ioBaseOf = name => { const n = String(name || '').toLowerCase(); const b = IO_BASE.find(([x]) => x.toLowerCase() === n || IO_ALIAS[x].some(a => a.toLowerCase() === n)); return b ? b[0] : null; };
// drains from Current status: everything that drains except Foley (that is U/O); NG only while on decompression
function ioDrains(p){
  const st = p.status || {}, dec = /decompression/i.test((st.diet || {}).v || '');
  return (st.tubes || []).filter(t => TUBE_IO_RE.test(t.name) && !/foley/i.test(t.name) && (!/\bNG\b/i.test(t.name) || dec)).map(t => t.name);
}
// the latest earlier day with I/O, for 「前 x」
const ioPrevDate = (p, d) => Object.keys(p.io || {}).filter(x => x < d).sort().pop() || null;
function ioPrevVal(p, d, name){
  const pd = ioPrevDate(p, d); if(!pd) return null;
  const b = ioBaseOf(name), it = (p.io[pd].items || []).find(x => x.name === name || (b && ioBaseOf(x.name) === b));
  return it ? ioTotal(it) : null;
}
// colored only when the balance is large: over +500 red, under −500 green
const balCls = v => !has(v) ? '' : v > 500 ? 'pos' : v < -500 ? 'neg' : '';
const balText = v => !has(v) ? '' : v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0';   // shown red (+) / green (−)
const tubeCat = n => /Foley|PCN|cystostomy|nephrostomy/i.test(n) ? 'urine' : /VB|JP|drain|pigtail|hemovac|引流|T.?tube|PTCD|PTGBD|ENBD|chest tube|penrose/i.test(n) ? 'vb' : 'other';
// drains offered by 「＋ 其他項目」 on the I/O sheet
const IO_ADD = ['大便','NG','T-tube','PTCD','PTGBD','JP(R)','JP(L)','Hemovac','Pigtail','Chest tube','VB(L)','VB(R)'];
// With d (entry sheet), drains recorded on the last earlier day come back as empty rows, so a T-tube is not typed again every day.
function ioCarry(p, d){
  const prev = Object.keys(p.io || {}).filter(x => x < d && (p.io[x].items || []).length).sort().pop();
  if(!prev) return [];
  return p.io[prev].items.filter(it => ioTotal(it) != null && TUBE_IO_RE.test(it.name) && !ioBaseOf(it.name))
    .map(it => ({name:it.name, cat:it.cat === 'intake' ? 'intake' : tubeCat(it.name) === 'other' ? (it.cat || 'other') : tubeCat(it.name)}));
}
function ioLayout(p, items, d){
  const fixed = [];
  const addF = (name, cat) => { if(!fixed.some(f => f.name === name)) fixed.push({name, cat}); };
  IO_BASE.forEach(([n, c]) => addF(n, c));
  ioDrains(p).forEach(n => addF(n, tubeCat(n)));
  if(d) ioCarry(p, d).forEach(x => addF(x.name, x.cat));
  const used = new Set();
  const isBase = f => IO_BASE.some(([n]) => n === f.name);
  const out = fixed.map(f => {
    const i = (items || []).findIndex((x, j) => !used.has(j) && (x.name === f.name || (isBase(f) && ioBaseOf(x.name) === f.name)));
    if(i < 0) return {...f}; used.add(i);
    return isBase(f) ? {...items[i], name:f.name, cat:f.cat} : {...items[i]};   // old 小便 / Foley rows land on U/O
  });
  (items || []).forEach((x, j) => { if(!used.has(j)) out.push({...x}); });
  return out;
}
// Save one row from the sheet: whole-day mode keeps only Total; shift mode keeps the shifts, or the Total until shifts are filled.
function ioClean(it, mode){
  const o = {name:it.name, cat:it.cat || guessCat(it.name)};
  if(it.src) o.src = it.src; if(it.color) o.color = it.color; if(it.irrigation) o.irrigation = true; if(it.diet) o.diet = it.diet;
  const sh = ['d','e','n'].filter(k => has(it[k]));
  if(mode === 'total'){ const t = ioTotal(it); if(t != null) o.total = t; }
  else if(sh.length) sh.forEach(k => o[k] = +it[k]);
  else if(has(it.total)) o.total = +it.total;
  return o;
}

// ---------- follow-up marks on the list: I/O, Lab, 燒, 影, 病理, 會 ----------
const TRACK = [['io','I/O'],['lab','Lab'],['fever','燒'],['vs','VS'],['img','影'],['path','病理'],['consult','會']];
const TUBE_IO_RE = /VB|JP|Foley|NG|PCN|pigtail|cystostomy|drain|hemovac|T.?tube|PTCD|PTGBD|ENBD|chest tube|penrose/i;
// Exams are listed top to bottom in the order they happen: by date, then time (a day's untimed ones after its timed ones); 待排 last.
const examKey = e => (e.date || '9999-99-99') + ' ' + (e.time || '99:99');
const byExamTime = (a, b) => examKey(a).localeCompare(examKey(b));
// 不用記 (seen without a result) takes an exam off at once; one with a result stays a day so it can be read back
const visibleExams = (p, d) => ((p.status || {}).exams || []).filter(e => !e.seen && (!e.date || e.date >= addDays(d, -1) || examState(p, e, d).k !== 'done')).sort(byExamTime);
// Each mark: shown (grey) when the rule or a manual "追蹤" says so; red when it needs doing today.
function trackFlags(p, d){
  const t = today(), tr = p.track || {}, st = p.status || {};
  const undone = kind => (p.todos || []).filter(x => x.kind === kind && !x.done);
  const auto = {
    io: [!p.noIO && ((st.tubes || []).some(tb => TUBE_IO_RE.test(tb.name)) || !!(p.io || {})[addDays(d, -1)]), d === t && p.ioSeen !== t],   // 無 I/O: not followed
    lab: [undone('lab').length > 0 || (p.follow || []).some(f => f.kind === 'lab' && !f.done), labDue(p, d).length > 0 || followDue(p, d).some(f => f.kind === 'lab')],
    fever: [hasFever(p, d), true],
    vs: [hasVsAlert(p, d), true],
    img: [visibleExams(p, d).length > 0, examFollowsDue(p, d).length > 0],
    path: [!!p.opDate && !isPending(p) && d >= p.opDate && p.pathDone !== p.opDate, !!p.opDate && dayDiff(p.opDate, d) >= 3],
    consult: [undone('consult').length > 0 || followDue(p, d).some(f => f.kind === 'consult'), followDue(p, d).some(f => f.kind === 'consult')]
  };
  const out = [];
  for(const [k, label] of TRACK){
    const [on, red] = auto[k];
    if(tr[k] === 'off' || (!on && tr[k] !== 'on')) continue;
    out.push({k, label, red: on && red, auto:on});
  }
  for(const c of tr.custom || []) out.push({k:'c:' + c.id, label:c.t, red:false, custom:true});
  return out;
}
// Orders not ticked yet (the list row turns yellow until they are)
const openTodos = p => (p.todos || []).filter(x => !x.done && !(x.rep && x.due > today()));   // a Q1.4 order counts only on its draw days
// 加護病房: bed number 25xx on any floor (e.g. 5F2503)
const isICU = p => /^\d+[A-Z]25\d\d/i.test(bedShort(p.bed));
// Discharge: 今出 / 明出 / 後出 / next Sat / next Sun
// An MBD order is written on one day and read on the next: 「MBD 12/14（明出）」 written 12/13 reads 「（今出）」 on 12/14.
// The stored text is kept; only what is shown follows the day it is read.
function todoText(x, d){
  if(x.kind !== 'mbd') return x.t;
  const m = /^MBD (\d{1,2})\/(\d{1,2})(（[^）]*）)?/.exec(x.t || ''); if(!m) return x.t;
  const from = x.d || d, y = +from.slice(0, 4);
  let date = `${y}-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
  if(dayDiff(from, date) < -180) date = `${y + 1}${date.slice(4)}`;
  const n = dayDiff(d, date), old = m[3] || '';
  const lbl = n === 0 ? '今出' : n === 1 ? (/今辦/.test(old) && x.d === d ? '今辦明出' : '明出') : n === 2 ? '後出' : n > 2 ? `週${wd(date)}出` : '已過出院日';
  return `MBD ${m[1]}/${m[2]}（${lbl}）` + x.t.slice(m[0].length);
}
function mbdOptions(t){ return [['今出', t], ['明出', addDays(t, 1)], ['後出', addDays(t, 2)], ['W6', nextWeekday(t, 6)], ['W7', nextWeekday(t, 7)]]; }
// RTC: Monday–Friday of next week
function nextWeekDays(t){
  const mon = addDays(t, 7 - ((new Date(t+'T00:00').getDay() + 6) % 7));
  return [0,1,2,3,4].map(i => addDays(mon, i));
}
// wheel start from the current rate ("NS 80" -> 80), snapped to 20s; 60 when there is none
const nearestRate = v => { const m = String(v || '').match(/(\d+)\s*$/); const n = m ? +m[1] : 0; return n ? Math.min(300, Math.max(10, Math.round(n / 10) * 10)) : 60; };
function addTodo(p, text, opts){
  text = String(text||'').trim(); if(!text) return null;
  const o = opts || {};
  const x = {id:uid(), t:text, d:o.d || today(), done:false, due:o.due || null, kind:o.kind || null};
  if(o.rep) x.rep = o.rep;   // standing order: weekdays it repeats on (1 = Mon … 7 = Sun)
  (p.todos = p.todos || []).push(x);
  return x;
}
// Lab reminders: a lab order is due on its date (today also shows overdue ones) until labs for that date are entered.
function labDue(p, d){
  return (p.todos || []).filter(x => x.kind === 'lab' && !x.done && x.due && (x.due === d || (d === today() && x.due < d)));
}
function markLabsDone(p, date){
  for(const x of p.todos || []) if(x.kind === 'lab' && !x.done && x.due && x.due <= date) finishTodo(x, date);
  closeFollows(p, 'lab', date, today());
}
// Lab frequencies: weekdays it is drawn on (1 = Mon … 7 = Sun); QOD is [0] = every other day
const LAB_FREQ = {'QD':[1,2,3,4,5,6,7], 'QOD':[0], 'Q1.3.5':[1,3,5], 'Q1.4':[1,4], 'Q2.5':[2,5], 'Q3.6':[3,6]};
const freqText = days => days.includes(0) ? '隔天' : days.length === 7 ? '每天' : '每週' + days.map(n => '一二三四五六日'[n - 1]).join('、');
// 「W4 12/17 14:00」: how dates are said on rounds (W1 = Monday … W7 = Sunday)
const wnum = s => new Date(s + 'T00:00').getDay() || 7;
const wdate = (s, time) => s ? `W${wnum(s)} ${md(s)}${time ? ' ' + time : ''}` : '';
// first day after `after` that falls on one of the weekdays (1 = Mon … 7 = Sun)
function nextRep(days, after){
  if(days.includes(0)) return addDays(after, 2);
  for(let i = 1; i <= 7; i++){ const x = addDays(after, i), w = new Date(x + 'T00:00').getDay() || 7; if(days.includes(w)) return x; }
  return null;
}
// Tick an order. A standing order (Q1.4) moves on to its next day instead of closing.
function finishTodo(x, d){
  if(x.rep){ x.due = nextRep(x.rep, x.due && x.due > d ? x.due : d); return 'next'; }
  x.done = true; x.doneOn = d; return 'done';
}
// Things to follow up on day d (lab drawn, image done): shown as an unread badge on the bed until handled.
const FOLLOW_KINDS = ['lab','exam'];
function followUps(p, d){
  return (p.todos || []).filter(x => FOLLOW_KINDS.includes(x.kind) && !x.done && x.due && (x.due === d || (d === today() && x.due < d)));
}
// Antibiotics in use: from the med list (p.abx, kept by imports) plus ones picked by hand (p.abxManual).
const abxName = k => k[0].toUpperCase() + k.slice(1);
function abxList(p){
  const m = new Map();
  for(const [k, start] of Object.entries(p.abx || {})) m.set(k, {k, name:abxName(k), start, manual:false});
  for(const [k, o] of Object.entries(p.abxManual || {})){
    const cur = m.get(k);
    m.set(k, {k, name:o.name || abxName(k), start: cur && cur.start < o.start ? cur.start : o.start, manual:true});
  }
  return [...m.values()].sort((a,b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name));
}
// Current status edited directly (no order): diet / ivf / tube / abx.
function setStatus(p, kind, v, d){
  const st = p.status = {...emptyStatus(), ...(p.status || {})};
  switch(kind){
    case 'diet': st.diet = !v ? null : st.diet && st.diet.v === v ? st.diet : {v, since:d}; break;
    case 'ivf': st.ivf = !v || v === 'DC' ? null : st.ivf && ivfLines(v).every(l => ivfLines(st.ivf.v).includes(l)) ? {...st.ivf, v} : {v, since:d}; break;   // stopping one line keeps the start date
    case 'tube':
      if(st.tubes.some(t => t.name === v)) st.tubes = st.tubes.filter(t => t.name !== v);
      else st.tubes.push({name:v, since:d});
      break;
    case 'abxAdd': { const k = abxKey(v.name); p.abxManual = p.abxManual || {}; if(!abxList(p).some(a => a.k === k)) p.abxManual[k] = {name:v.name.trim(), start:v.start || d}; break; }
    case 'abxStart': { const k = v.k; if(p.abxManual && p.abxManual[k]) p.abxManual[k].start = v.start; if(p.abx && p.abx[k]) p.abx[k] = v.start; break; }
    case 'abxStop': if(p.abxManual) delete p.abxManual[v]; if(p.abx) delete p.abx[v]; break;
  }
}
function remindersOn(d){
  const out = [];
  for(const p of patientsOn(d, '')){
    for(const x of p.todos || [])   // an order not yet opened in HIS on its day (labs / images are followed in p.follow)
      if(x.due && !x.done && (x.due === d || (d === today() && x.due < d))) out.push({p, x});
    for(const f of followDue(p, d)) out.push({p, x:{...f, follow:true}});
  }
  return out;
}

// ---------- 追結果: ticking a Lab / Image order means "opened in HIS"; its result is then followed on its day ----------
// p.follow = [{id, src (todo id), kind:'lab'|'exam', t, ex (exam text), due, done, doneOn}]
// Lab: STAT → the same day, CM → the next morning (the order's due); closed by entering that day's Lab or 已追.
// Image: its date (or the day ordered); closed when its 留言板 result is written or 已追.
function startFollow(p, x, d, due){
  if(!['lab','consult'].includes(x.kind)) return;   // exams are followed from their Kardex date (examFollowsDue)
  p.follow = p.follow || [];
  if(p.follow.some(f => f.src === x.id && f.due === (due || d) && !f.done)) return;
  const ex = x.kind === 'exam' ? x.t.replace(/^Arrange\s+/, '') : null;
  const t = x.kind === 'lab' ? x.t.replace(/\s*\(\d{1,2}\/\d{1,2}\)$/, '') : x.kind === 'consult' ? x.t.replace(/^Consult\s*/i, '') + ' 會診' : ex;
  p.follow.push({id:uid(), src:x.id, kind:x.kind, t, ex, due:due || d, done:false});
}
function stopFollow(p, x){ p.follow = (p.follow || []).filter(f => f.src !== x.id || f.done); }
// tick / untick an order; returns 'next' for a repeating lab (its next draw day is set)
function tickTodo(p, x, on, d){
  if(on){ const due = x.due || d; const r = finishTodo(x, d); startFollow(p, x, d, x.kind === 'lab' ? due : (x.due && r !== 'next' ? x.due : d)); return r; }
  x.done = false; x.doneOn = null; stopFollow(p, x); return 'undone';
}
const followDue = (p, d) => (p.follow || []).filter(f => !f.done && f.due <= d);
const isStat = t => /\bSTAT\b|急/i.test(t || '');

// several exams typed in one line, split at commas / 、 / ； / 「 + 」 (but 「CT +C」 stays one)
const splitExams = text => String(text || '').split(/\s*[,，、;；]\s*|\s+\+\s+|\s+and\s+/i).map(x => x.trim()).filter(Boolean);
// 出院: 「MBD 12/16（今辦明出）」 read as of day d, from the latest discharge order (todoText keeps 今出／明出 right)
function mbdLabel(p, d){
  if(!p.mbd || p.mbd < d || p.dischargedOn) return '';
  const x = (p.todos || []).filter(y => y.kind === 'mbd' && y.t.includes(md(p.mbd))).sort((a, b) => (b.d || '').localeCompare(a.d || ''))[0];
  return todoText(x || {kind:'mbd', t:`MBD ${md(p.mbd)}${p.mbdLabel ? `（${p.mbdLabel}）` : ''}`, d:p.mbdOn || d}, d);
}
// ---------- 檢查: 待排 → 已排 → 今天 → 追報告 → 結果 (the date is the one the nurses give on the Kardex) ----------
const sameExam = (a, b) => !!a && !!b && (a === b || a.startsWith(b) || b.startsWith(a));
// A result belongs to one scheduled exam: by its id; an older result without one only by the same name on the same day
// (so a second KUB a week later, or 「CT」 vs 「CT chest」, is not taken as done by an earlier result)
const exNorm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const exMatch = (b, e) => !!b.ex && (b.exId ? b.exId === e.id : exNorm(b.ex) === exNorm(e.text) && (!b.exDate || !e.date || b.exDate === e.date));
const examResult = (p, e) => (p.board || []).find(b => b.t && exMatch(b, e));
function examState(p, e, d){
  const r = examResult(p, e);
  if(r) return {k:'done', r};
  if(e.seen) return {k:'seen'};
  if(!e.date) return {k:'wait'};
  if(e.date > d) return {k:'set'};
  return {k:e.date === d ? 'today' : 'report'};
}
// 待追結果: an exam from its day on, until a result is written or 已追
const examFollowsDue = (p, d) => ((p.status || {}).exams || []).filter(e => e.date && e.date <= d && !examResult(p, e) && !e.seen).sort(byExamTime);

// ---------- 抽血: what is drawn today (晨間查房 ⏰ 追 Lab) and the schedule (報告) — STAT is left to 待追結果 ----------
const labLabel = t => String(t || '').replace(/\s*\(\d{1,2}\/\d{1,2}\)$/, '');
function labDrawsToday(p, d){
  const out = [], seen = new Set();
  // today's draws, and on today's page also a draw from an earlier day that was never ticked (the same ones labDue counts)
  const due = x => x.due === d || (d === today() && x.due && x.due < d);
  const lbl = (x, t) => labLabel(t) + (x.due < d ? `（${md(x.due)} 未抽）` : '');
  for(const f of p.follow || []) if(f.kind === 'lab' && !f.done && due(f) && !isStat(f.t)){ out.push(lbl(f, f.t)); seen.add(f.src); }
  for(const x of p.todos || []) if(x.kind === 'lab' && !x.done && due(x) && !isStat(x.t) && !seen.has(x.id)) out.push(lbl(x, x.t));
  return [...new Set(out)];
}
// [{when, t, rep}] sorted by date: one-off draws still to come, and each standing order with its next day
function labSchedule(p, d){
  const out = [], seen = new Set();
  for(const x of p.todos || []){
    if(x.kind !== 'lab' || isStat(x.t)) continue;
    if(x.rep && !x.done){ const today = (p.follow || []).some(f => f.src === x.id && f.due === d);
      out.push({when:today ? d : x.due, t:labLabel(x.t), rep:x.rep, next:today ? x.due : null}); seen.add(x.id); continue; }
    if(!x.done && x.due && x.due >= d){ out.push({when:x.due, t:labLabel(x.t)}); seen.add(x.id); }
  }
  for(const f of p.follow || []) if(f.kind === 'lab' && !f.done && f.due >= d && !isStat(f.t) && !seen.has(f.src)) out.push({when:f.due, t:labLabel(f.t)});
  const keys = new Set();   // the same draw ordered twice reads once
  return out.filter(x => { const k = x.when + '|' + x.t; if(keys.has(k)) return false; keys.add(k); return true; }).sort((a, b) => (a.when || '').localeCompare(b.when || ''));
}
function closeFollows(p, kind, upto, d){ for(const f of p.follow || []) if(!f.done && f.kind === kind && f.due <= upto){ f.done = true; f.doneOn = d || upto; } }

// ---------- 報告一句話: what is said to the attending, built from the record ----------
const labFlagOf = (p, date, k) => { const r = (p.labs || {})[date] || {}, v = r[k]; if(!has(v)) return '';
  const hl = ((p.labFlags || {})[date] || {})[k]; if(hl === 'H' || hl === 'L') return hl; if(hl) return '';
  const def = LAB_KEYS.find(x => x[0] === k); return def && def[2] != null && v < def[2] ? 'L' : def && def[3] != null && v > def[3] ? 'H' : ''; };
const shiftAtt = p => (S.settings.shiftAtts || []).includes(p.attending);
// a surgery date counts for this stay when it is on or after the day before admission (an earlier one is history)
const opThisStay = p => !!p.opDate && (!p.adm || p.opDate >= addDays(p.adm, -1));
// parts: [{t, c}] with c = 'h' head, 'bad' abnormal, 'ex' exam, 'pos'/'neg' balance, '' plain
function oneLineParts(p, d, opt){
  opt = opt || S.settings.oneLine || {};
  const out = [], add = (t, c) => { if(t) out.push({t, c:c || ''}); };
  const st = p.status || {};
  // dates written in the diagnosis read as 12/14; a coming surgery reads 「12/14 OP」 unless the text already says the date
  const head = String(p.short || p.dx || '').replace(/(\d{4})-(\d{2})-(\d{2})/g, (m, y, mo, da) => `${+mo}/${+da}`);
  let pod = opThisStay(p) ? podLabel(p.opDate, d) : '';
  if(pod && p.opDate > d) pod = head.includes(md(p.opDate)) ? '' : `${md(p.opDate)} OP`;
  add([head, pod].filter(Boolean).join(' ') || '（未填主診斷）', 'h');
  const mbd = mbdLabel(p, d); if(mbd) add(mbd, 'bad');   // 出院 planned: always in the line, 今出 / 明出 as of today
  // I/O: the day before (rounds look at yesterday's three shifts)
  const iod = p.noIO || opt.io === false ? null : Object.keys(p.io || {}).filter(x => x < d).sort().pop();   // 無 I/O: diet only; opt.io false: the caller draws I/O itself
  const diet = st.diet && st.diet.v;
  if(iod){
    const items = p.io[iod].items || [], it = n => items.find(x => x.name === n || ioBaseOf(x.name) === n);
    const fmt = x => { if(!x) return ''; const sh = ['d','e','n'].every(k => has(x[k])); return shiftAtt(p) && sh ? `${x.d}/${x.e}/${x.n}` : ioTotal(x); };
    const stamp = iod === addDays(d, -1) ? '' : `（${md(iod)}）`;
    const food = it('飲食'), water = it('水');
    add([diet, food && has(ioTotal(food)) ? `吃 ${ioTotal(food)}` : '', water && has(ioTotal(water)) ? `水 ${ioTotal(water)}` : ''].filter(Boolean).join(' ') + stamp);
    if(opt.uo !== false && it('U/O') && has(ioTotal(it('U/O')))) add('U/O ' + fmt(it('U/O')));
    for(const x of items.filter(x => !ioBaseOf(x.name) && x.cat !== 'intake' && has(ioTotal(x)) && x.src !== 'chart')){
      const pv = ioPrevVal(p, iod, x.name);
      add(`${x.name} ${fmt(x)}${has(pv) ? `（前 ${pv}）` : ''}`);
    }
    const b = p.io[iod].bal; if(has(b)) add('I/O ' + balText(b), balCls(b));
  } else if(opt.io !== false) add(diet);
  // Lab: abnormal values of the latest draw, with ↑↓ against the draw before.
  // opt.cmp (報告模式): the value of the draw before is written out — 「Lab 12/10→12/12：Hb 8.2→7.5」
  const ld = opt.lab === false ? null : Object.keys(p.labs || {}).filter(x => x <= d).sort().pop();   // opt.lab false: the caller draws labs itself
  if(ld){
    const prevOf = k => { const pd = Object.keys(p.labs).filter(x => x < ld && has(p.labs[x][k])).sort().pop(); return pd ? p.labs[pd][k] : null; };
    const pdraw = opt.cmp ? Object.keys(p.labs).filter(x => x < ld).sort().pop() : null;
    const ab = LAB_KEYS.filter(([k]) => labFlagOf(p, ld, k)).map(([k, l]) => { const v = p.labs[ld][k];
      if(opt.cmp){ const pv = pdraw ? p.labs[pdraw][k] : null, n = l.replace(/-/g, '\u2011'); return has(pv) ? `${n}\u00a0${+pv}→${+v}` : `${n}\u00a0${+v}`; }   // no line break inside one item
      const pv = prevOf(k); return `${l} ${+v}${!has(pv) ? '' : v > pv ? '↑' : v < pv ? '↓' : ''}`; });
    const when = opt.cmp && pdraw && ab.some(x => x.includes('→')) ? `Lab ${md(pdraw)}→${md(ld)}：` : ld >= addDays(d, -1) ? '' : `Lab ${md(ld)}：`;
    if(ab.length) add(when + ab.join(' '), 'bad'); else add(when ? when + '正常' : 'Lab 正常');
  }
  const nVit = out.length;
  if(opt.vit !== false){
    const e = vitWindow(p, d).sort((a, b) => b.at.localeCompare(a.at)).find(e => vitBad('T', e.T) || vitBad('HR', e.HR) || vitBad('SpO2', e.SpO2) || (has(e.SBP) && +e.SBP < 90) || e.levo);
    const at = x => (x.at.slice(0, 10) === d ? '' : md(x.at.slice(0, 10)) + ' ') + x.at.slice(11, 16);
    if(e) add([has(e.T) ? 'T ' + e.T : '', has(e.HR) ? 'HR ' + e.HR : '', has(e.SpO2) ? 'SpO₂ ' + e.SpO2 : '', has(e.SBP) ? `BP ${e.SBP}/${e.DBP ?? ''}` : '', e.levo ? 'Levophed' : ''].filter(Boolean).join(' ') + `（${at(e)}）`, 'bad');
    // a fever in the last three days is always reported, with how many days it has been afebrile
    const lf = lastFever(p, d);
    if(lf && lf.day <= 3 && !(e && has(e.T) && e.at === lf.at)) add(`Fever ${lf.T}（${at(lf)}）${lf.day ? `· 退燒第 ${lf.day} 天` : ''}`, 'bad');
    if(opt.stable && out.length === nVit) add('Vital stable', 'ok');   // 報告模式: nothing abnormal recorded reads as stable
  }
  if(opt.abx !== false) for(const a of abxList(p)) add(`${a.name} D${dayDiff(a.start, d) + 1}`);
  if(opt.ex !== false) for(const e of visibleExams(p, d)){
    if(e.date && e.date === p.opDate && head.includes(e.text)) continue;   // the surgery itself, already in the head
    add([e.text, e.date ? md(e.date) : '', e.time || ''].filter(Boolean).join(' '), 'ex');
  }
  return out;
}
// Lab block (報告 and 晨間查房): WBC · Hb · BUN/Cr · AST/ALT · CRP on a fixed line (always, normal or not),
// every other item only when abnormal; an abnormal value carries the 3 values before it for the trend.
const LAB_CORE = [['WBC'], ['Hb'], ['BUN','Crea'], ['AST','ALT'], ['CRP']];
const LAB_CORE_LABEL = {'BUN,Crea':'BUN/Cr', 'AST,ALT':'AST/ALT'};
function labPanel(p, d){
  const labs = p.labs || {}, dates = Object.keys(labs).filter(x => x <= d && Object.values(labs[x] || {}).some(has)).sort();   // a day with no values is not a draw
  const ld = dates[dates.length - 1]; if(!ld) return null;
  const item = k => {
    const kd = [...dates].reverse().find(x => has(labs[x][k])); if(!kd) return null;
    const f = labFlagOf(p, kd, k), v = +labs[kd][k];
    const prev = f ? dates.filter(x => x < kd && has(labs[x][k])).slice(-3).reverse().map(x => +labs[x][k]) : [];
    return {k, l:(LAB_KEYS.find(x => x[0] === k) || [k, k])[1], v, f, d:kd, prev};
  };
  const core = LAB_CORE.map(ks => ({label:LAB_CORE_LABEL[ks.join(',')] || ks[0], items:ks.map(item)})).filter(g => g.items.some(Boolean));
  const coreKeys = LAB_CORE.flat();
  const extraKeys = [...new Set(dates.flatMap(x => Object.keys(labs[x]).filter(k => !isKnownLab(k))))];
  const handTyped = x => ((p.labFlags || {})[x.d] || {})[x.k] === '?' && x.d === ld;   // typed in by hand: no range, show on its day
  const other = [...LAB_KEYS.map(([k]) => k).filter(k => !coreKeys.includes(k)), ...extraKeys].map(item).filter(x => x && (x.f || handTyped(x)));
  return {date:ld, core, other};
}
// ---- 報告卡 Lab, the short version: only what is worth saying out loud ----
// line 1 blood (WBC Hb Plt), line 2 chemistry (CRP first, pairs kept together). WBC, Hb and CRP always; anything else only when it is
// newly abnormal, changed a lot, critical or typed in by hand. The value before is shown only when the change is big.
// Not drawn this time: abnormal (and the three core items) go to a grey line with their date; stable abnormal go there as 穩定.
const LAB_GROUPS = [['WBC', 'Hb', 'Plt'], ['CRP', ['BUN','Crea'], ['Na','K'], ['AST','ALT'], ['BilT','BilD'], 'ALKP', 'GGT', 'Alb', 'INR', 'Lac']];
const LAB_PAIR_LABEL = {'BUN,Crea':'BUN/Cr', 'Na,K':'Na/K', 'AST,ALT':'AST/ALT', 'BilT,BilD':'Bil T/D'};
const LAB_BRIEF_CORE = ['WBC', 'Hb', 'CRP'];
const LAB_CRIT = {K:[2.8, 6], Na:[125, 155], Hb:[7, null], Plt:[50, null], WBC:[2, 25]};   // provisional, until the hospital's own critical values
const LAB_BIG_ABS = {Crea:0.3, Hb:2, K:1, Na:6};   // a change this size matters even when it is under the % threshold
const sig3 = v => { const a = Math.abs(v); return String(+(a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2))); };
function labBrief(p, d){
  const labs = p.labs || {}, dates = Object.keys(labs).filter(x => x <= d && Object.values(labs[x] || {}).some(has)).sort();
  const ld = dates[dates.length - 1]; if(!ld) return null;
  const item = k => {
    const kd = [...dates].reverse().find(x => has(labs[x][k])); if(!kd) return null;
    const v = +labs[kd][k], f = labFlagOf(p, kd, k), pd = [...dates].reverse().find(x => x < kd && has(labs[x][k]));
    const pv = pd ? +labs[pd][k] : null, pf = pd ? labFlagOf(p, pd, k) : '';
    const core = LAB_BRIEF_CORE.includes(k), c = LAB_CRIT[k];
    const big = pv != null && (Math.abs(v - pv) >= Math.abs(pv) * (core ? 0.15 : 0.3) || (LAB_BIG_ABS[k] != null && Math.abs(v - pv) >= LAB_BIG_ABS[k])) && v !== pv;
    return {k, v, f, d:kd, pv, big, newAb:!!(f && f !== '?' && (pd == null || !pf)), crit:!!(c && ((c[0] != null && v < c[0]) || (c[1] != null && v > c[1]))),
      typed:((p.labFlags || {})[kd] || {})[k] === '?'};
  };
  const extra = [...new Set(dates.flatMap(x => Object.keys(labs[x]).filter(k => !isKnownLab(k))))];
  const groups = [LAB_GROUPS[0], [...LAB_GROUPS[1], ...extra]];
  const lines = [], gray = [];
  for(const g of groups){
    const line = [];
    for(const e of g){
      const keys = Array.isArray(e) ? e : [e];
      const its = keys.map(item).filter(Boolean); if(!its.length) continue;
      const now = its.filter(x => x.d === ld), core = keys.some(k => LAB_BRIEF_CORE.includes(k));
      const nameOf = xs => xs.length === keys.length && keys.length > 1 ? LAB_PAIR_LABEL[keys.join(',')] : xs.map(x => (LAB_KEYS.find(y => y[0] === x.k) || [x.k, x.k])[1]).join('/');
      const label = nameOf(now.length ? now : its);
      if(now.length){
        const show = core || now.some(x => x.crit || x.typed || (x.f && (x.newAb || x.big)));
        if(show){ const big = now.some(x => x.big);
          line.push({label, its:now, crit:now.some(x => x.crit), prev:big && now.every(x => x.pv != null) ? now.map(x => x.pv) : null,
            arrow:big ? (now.some(x => x.big && x.v > x.pv) ? '↑' : '↓') : ''}); }
        else if(now.some(x => x.f && x.f !== '?')) gray.push({label, its:now, stable:true});
      } else if(core || its.some(x => x.f && x.f !== '?')) gray.push({label, its, date:its[0].d});
    }
    if(line.length) lines.push(line);
  }
  return {date:ld, lines, gray};
}
const oneLineText = (p, d, opt) => oneLineParts(p, d, opt).map(x => x.t).join(' · ');

// ---------- 床邊快速記 order: "CXR, STAT CBC, 改 NPO, remove Foley, DC TPN, 會診腎臟科" ----------
const QO_LABS = /\b(CBC(?:\/DC)?|DC|CRP|BCS|BUN|Crea|Cr|Na|K|lytes?|electrolytes?|LFT|AST|ALT|Bil|PT|INR|aPTT|ABG|lactate|Alb|Mg|Ca|P|B\/C|U\/C|PCT|troponin|amylase|lipase)\b/ig;
// A line becomes a structured order only when every word in it is understood; anything else
// (「Pending B/C」「追 CT 結果」「full work up」) is kept exactly as typed.
const QO_FILL = /\bx\s*\d\b|\b(on|CM|STAT|AM|today|tomorrow|f\/u|recheck|check|try|start|advance|diet|to|and|then|please)\b|急|今天|明天|明早|今晚|抽血|抽|照|再|改|進|吃|開|，|。|\+|&|\/|·|→/gi;
// Lab frequency written in the quick line: QD, QOD, Q1.4 / QW1.4 / Q14, Q2.5, Q3.6, Q1.3.5, 每天, 隔天
const QO_FREQ = /\bQ\s*W?\s*(?:1\.?3\.?5|1\.?4|2\.?5|3\.?6)\b|\bQOD\b|\bQD\b|每天|隔天/i;
const freqKey = x => { const v = x.toUpperCase().replace(/[\sW.]/g, ''); return /QOD|隔天/.test(v) ? 'QOD' : /QD|每天/.test(v) ? 'QD' : {Q135:'Q1.3.5', Q14:'Q1.4', Q25:'Q2.5', Q36:'Q3.6'}[v] || null; };
const LAB_CANON = ['CBC/DC','CBC','DC','CRP','BCS','BUN','Crea','Na','K','LFT','AST','ALT','Bil','PT','INR','aPTT','ABG','Lactate','Alb','Mg','Ca','P','B/C','U/C','PCT','Troponin','Amylase','Lipase'];
const labCanon = x => /^cr$/i.test(x) ? 'Crea' : /^lytes?$|^electrolytes?$/i.test(x) ? 'Na/K' : LAB_CANON.find(c => c.toLowerCase() === x.toLowerCase()) || x;
const qoLeft = (s, ...res) => { let r = s; for(const re of res) r = r.replace(re, ' '); return r.replace(QO_FILL, ' ').replace(/[\s:：()（）.-]+/g, ''); };
function parseQuickOrders(text, p){
  const st = (p && p.status) || {};
  let statOn = false;   // 「STAT CBC, K」: K is STAT too
  return String(text || '').split(/[,，、;；\n]+/).map(x => x.trim()).filter(Boolean).map(s => {
    let m;
    if(/\bNPO\b|禁食/i.test(s) && !qoLeft(s, /\bNPO\b|禁食/gi)) return {kind:'diet', data:{v:'NPO'}, show:'Diet → NPO'};
    if((m = s.match(/\b(sip water|clear(?: liquid)?|full liquid|soft|full)\b/i)) && !qoLeft(s, /\b(sip water|clear(?: liquid)?|full liquid|soft|full)\b/gi)){
      const v = DIETS.find(x => x.toLowerCase().startsWith(m[1].toLowerCase())) || m[1];
      return {kind:'diet', data:{v}, show:`Diet → ${v}`};
    }
    if((m = s.match(/(?:remove|拔(?:除)?)\s*([A-Za-z][\w\-()]*(?:\s+tube)?)/i)) || (m = s.match(/([A-Za-z][\w\-()]*(?:\s+tube)?)\s*(?:remove|拔(?:除)?)/i))){
      const want = m[1].toLowerCase(), tube = (st.tubes || []).find(t => s.toLowerCase().includes(t.name.toLowerCase())) || (st.tubes || []).find(t => t.name.toLowerCase().startsWith(want));
      const name = tube ? tube.name : m[1].replace(/^foley$/i, 'Foley');
      return {kind:'tubeOut', data:{name}, show:`Remove ${name}`};
    }
    if((m = s.match(/^\s*(?:DC|停)\s*(.+)$/i))){
      const what = m[1].trim(), base = ivfPlanned(st), line = ivfLines(base).map(ivfParse).find(l => l.type.toLowerCase().startsWith(what.toLowerCase()));
      if(/^(IVF|點滴)$/i.test(what)) return {kind:'ivf', data:{v:'DC'}, show:'DC IVF'};
      if(line) return {kind:'ivf', data:{v:ivfEdit(base, {dc:line.type}) || 'DC'}, show:`DC ${line.type}`};
      return {kind:'drugDC', data:{name:what}, show:`DC ${what}`};
    }
    if((m = s.match(/^\s*(?:會診|consult)\s*(.+)/i)) || (m = s.match(/^\s*(.+?)\s*(?:會診|consult)\s*$/i))) return {kind:'consult', data:{dept:m[1].trim()}, show:`Consult ${m[1].trim()}`};
    if(/\b(CXR|KUB|x-?ray|chest film)\b|胸片/i.test(s) && !qoLeft(s, /\b(CXR|KUB|x-?ray|chest film)\b|胸片/gi)){
      const text = /KUB/i.test(s) ? 'KUB' : 'CXR';
      return {kind:'exam', data:{text, date:null}, due:'today', show:`${text}（今天）`};
    }
    if((m = s.match(/^\s*(?:f\/u|arrange|安排|排)?\s*\b(CT|MRI|echo|sono|DVU|IVP|RGP|VCUG|bone scan)\b.*/i))) return {kind:'exam', data:{text:m[0].trim(), date:null}, show:m[0].trim()};
    const fm = s.match(QO_FREQ), freq = fm ? freqKey(fm[0]) : null, sl = fm ? s.replace(QO_FREQ, ' ') : s;
    const labs = sl.match(QO_LABS);
    if(labs && freq && !qoLeft(sl, QO_LABS)){   // 「CBC/DC QOD」「BCS QW1.4」: a standing order, the same as the frequency button
      const set = [...new Set(labs.map(x => labCanon(x)))].join(', ');
      return {kind:'lab', data:{set, label:freq, rep:LAB_FREQ[freq]}, lab:'rep', show:`${set} ${freq}（${freqText(LAB_FREQ[freq])}）`};
    }
    if(labs && !qoLeft(s, QO_LABS)){
      const CANON = ['CBC/DC','CBC','DC','CRP','BCS','BUN','Crea','Na','K','LFT','AST','ALT','Bil','PT','INR','aPTT','ABG','Lactate','Alb','Mg','Ca','P','B/C','U/C','PCT','Troponin','Amylase','Lipase'];
      const canon = x => /^cr$/i.test(x) ? 'Crea' : /^lytes?$|^electrolytes?$/i.test(x) ? 'Na/K' : CANON.find(c => c.toLowerCase() === x.toLowerCase()) || x;
      const stat = /\bSTAT\b|急/i.test(s) || (statOn && !/\bCM\b|明早/i.test(s)); statOn = stat;
      const set = [...new Set(labs.map(canon))].join(', ');
      return {kind:'lab', data:{set, label:stat ? 'Stat' : 'CM'}, lab:stat ? 'stat' : 'cm', show:stat ? `STAT ${set}` : `${set} on CM`};
    }
    return {kind:'text', data:{text:s}, show:s};
  });
}

function dischargeMeds(p){ return (p.meds || []).filter(m => !m.own); }
function antiList(p){
  const list = [...(p.anti || [])];
  for(const a of findAnti([p.dx, p.hx].filter(Boolean).join('\n'))) if(!list.some(x => x.drug === a.drug)) list.push(a);
  const onMeds = findAnti((p.meds || []).map(m => m.n).join('\n'));
  for(const a of onMeds) if(!list.some(x => x.drug === a.drug)) list.push(a);
  return list.map(a => ({...a, onMed:onMeds.some(x => x.drug === a.drug)})).map(a => {
    const days = a.holdDays ?? (ANTI.find(x => x[0] === a.drug) || [])[2] ?? null;
    return {...a, days, ref:a.holdDays == null, stop: p.opDate && days ? addDays(p.opDate, -days) : null};
  });
}
// ---------- automatic reminders (run on every render) ----------
// 抗凝血劑: 術前「停 X」from the stop date, 術後「Resume X？」from POD1, repeating daily until ticked
// or the med list shows it (stopped / back on). Deleting one (×) means "not for this patient": p.autoOff.
// 檢查: every arranged exam gets a 留言板 entry for writing the result.
function medsHas(p, drug){ const a = ANTI.find(x => x[0] === drug); const re = a ? a[1] : new RegExp(drug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); return (p.meds || []).some(m => re.test(m.n)); }
function syncAuto(p, t){
  if(!admittedNow(p)) return false;
  p.autoOff = p.autoOff || {}; p.todos = p.todos || []; p.board = p.board || [];
  let changed = false;
  const op = p.opDate || null, medsAfter = d => !!p.medsDate && p.medsDate >= d;
  // one todo per key (two phones can each create one)
  const seen = {};
  p.todos = p.todos.filter(x => { if(!x.auto) return true; if(seen[x.auto]){ changed = true; if(x.done) seen[x.auto].done = true; return false; } seen[x.auto] = x; return true; });
  // surgery date changed or cleared: open reminders for the old date go
  const before = p.todos.length;
  p.todos = p.todos.filter(x => !(x.kind === 'anti' && x.auto && !x.done && x.op !== op));
  if(p.todos.length !== before) changed = true;
  const find = k => p.todos.find(x => x.auto === k);
  const add = (k, text, due) => { p.todos.push({id:uid(), t:text, d:t, kind:'anti', due, done:false, auto:k, op}); changed = true; };
  const finish = (x, note) => { x.done = true; x.doneOn = t; x.autoDone = note; changed = true; };
  // the drug was on this stay's med list at some point (so 術後加回 makes sense)
  for(const a of antiList(p)) if(a.onMed){ p.antiSeen = p.antiSeen || {}; if(!p.antiSeen[a.drug]){ p.antiSeen[a.drug] = t; changed = true; } }
  if(op && opThisStay(p) && !p.autoOff.anti){
    const list = antiList(p);
    // 加回 only for a drug the patient was really on: seen on the med list this stay, or one whose 停藥 reminder came up for this surgery
    const listed = a => (p.anti || []).some(x => x.drug === a.drug);   // named in the record / surgery booking, not just a word in the Hx
    const drugs = new Set([...list.filter(a => a.onMed || listed(a) || (p.antiSeen || {})[a.drug]).map(a => a.drug), ...p.todos.filter(x => x.kind === 'anti' && x.op === op && x.auto.startsWith('antiStop')).map(x => x.auto.split(':')[1])]);
    for(const a of list){
      const k = `antiStop:${a.drug}:${op}`;
      if(!a.days || find(k) || p.autoOff[k] || t > op) continue;
      const due = addDays(op, -a.days);
      if(t < due) continue;
      if(medsAfter(due) && !medsHas(p, a.drug)) continue;   // already off
      if(!a.onMed && !listed(a)) { add(k, `確認是否有在吃 ${a.drug}（病史提到；OP ${md(op)}）`, due); continue; }
      add(k, t > due ? `確認已停 ${a.drug}（應於 ${md(due)} 停，OP ${md(op)}）` : `停 ${a.drug}（OP ${md(op)}，術前 ${a.days} 天，參考）`, due);
    }
    for(const drug of drugs){
      const k = `antiResume:${drug}:${op}`, due = addDays(op, 1);
      if(t < due || find(k) || p.autoOff[k]) continue;
      if(medsAfter(due) && medsHas(p, drug)) continue;     // already back on
      add(k, `Resume ${drug}？（POD1 起每天提醒）`, due);
    }
  }
  for(const x of p.todos){
    if(!x.auto || x.done || x.kind !== 'anti') continue;
    const [rule, drug] = x.auto.split(':');
    if(rule === 'antiStop' && t > x.op) finish(x, '已開刀');
    else if(rule === 'antiStop' && medsAfter(x.due) && !medsHas(p, drug)) finish(x, '用藥已沒有');
    else if(rule === 'antiResume' && medsAfter(x.due) && medsHas(p, drug)) finish(x, '用藥已出現');
  }
  const exams = (p.status && p.status.exams) || [];
  for(const f of p.follow || []){
    if(f.done || f.kind !== 'exam') continue;
    const b = p.board.find(x => x.ex && x.t && sameExam(x.ex, f.ex));
    if(b || exams.some(e => sameExam(e.text, f.ex))){ f.done = true; f.doneOn = t; changed = true; }
  }
  for(const e of exams){   // a result follows its exam when the exam is rescheduled; older results get the exam's id once
    const b = p.board.find(x => x.exId === e.id) || p.board.find(x => !x.exId && x.ex === e.text && (!x.exDate || x.exDate === e.date));
    if(b && !b.exId){ b.exId = e.id; changed = true; }
    if(b && (b.exDate || null) !== (e.date || null)){ b.exDate = e.date || null; changed = true; }
  }
  return changed;
}
// Hx lines with the antithrombotic stop date written inline: "CAD s/p PCI, on aspirin（11/4 停用）".
const splitLines = s => String(s || '').split('\n').map(x => x.trim()).filter(Boolean);
function hxLines(p){ return tagAnti(p, splitLines(p.hx)); }
// One diagnosis list: the first item is the main dx, the rest are Underlying (p.dx lines, then p.hx lines).
function diagItems(p){ const l = [...splitLines(p.dx), ...splitLines(p.hx)]; return l.length ? l : splitLines(p.short); }
function diagLines(p){ return tagAnti(p, diagItems(p)); }
function setDiag(p, items){
  const l = items.map(s => stripHash(String(s).trim())).filter(Boolean);
  p.dx = l[0] || ''; p.hx = l.slice(1).join('\n');
}
function tagAnti(p, texts){
  const lines = texts.map(text => ({text, anti:null}));
  for(const a of antiList(p)){
    const re = (ANTI.find(x => x[0] === a.drug) || [])[1];
    const line = re && lines.find(l => re.test(l.text));
    if(line) line.anti = a; else lines.push({text:a.drug, anti:a});
  }
  return lines.map(l => ({text:l.text, tag: !l.anti ? '' : l.anti.stop ? `（${md(l.anti.stop)} 停用）` : l.anti.days ? `（術前停 ${l.anti.days} 天）` : ''}));
}

// ---------- RTC suggestion from this month's clinic days ----------
function clinicDays(att, date){
  const m = S.months[ym(date)] || Object.values(S.months).slice(-1)[0];
  const a = m && (m.attendings || []).find(x => x.code === att);
  return a ? a.days : [];
}
function suggestRTC(att, from){
  const days = clinicDays(att, from);
  if(!days.length) return [addDays(from, 7), addDays(from, 14)];
  const out = []; let d = addDays(from, 5);
  for(let i = 0; i < 40 && out.length < 3; i++, d = addDays(d, 1)) if(days.includes(new Date(d+'T00:00').getDay())) out.push(d);
  return out;
}

// ---------- I/O ----------
function guessCat(name){
  const n = String(name||'');
  if(/飲食|藥物|點滴|輸血|IVF|TPN|intake|oral|含水|PO\b/i.test(n)) return 'intake';
  if(/尿|urine|foley|U\/?O\b|void|cystostomy|PCN/i.test(n)) return 'urine';
  if(/VB|vacuum|hemovac|JP|drain|引流/i.test(n)) return 'vb';
  return 'other';
}
const ioTotal = it => has(it.total) ? +it.total : (['d','e','n'].some(k => has(it[k])) ? ['d','e','n'].reduce((s,k) => s + (+it[k] || 0), 0) : null);
// Rows for display: Intake (or NG decompression), Urine, each VB, others.
function ioRows(p, date){
  const rec = p.io && p.io[date]; if(!rec) return [];
  const items = rec.items || [];
  const sum = list => {
    const r = {d:null, e:null, n:null, total:null};
    for(const it of list){ for(const k of ['d','e','n']) if(has(it[k])) r[k] = (r[k] || 0) + +it[k]; const t = ioTotal(it); if(t != null) r.total = (r.total || 0) + t; }
    return r;
  };
  const rows = [];
  const ngDecomp = p.status && p.status.diet && p.status.diet.v === 'NG decompression';
  const ng = items.filter(it => /\bNG\b/i.test(it.name));
  if(ngDecomp) rows.push({label:'NG decompression', ...sum(ng), parts:[]});
  const intake = items.filter(it => it.cat === 'intake');
  if(!ngDecomp && intake.length) rows.push({label:'Intake', ...sum(intake), parts:intake.length > 1 ? intake.map(it => `${it.name} ${ioTotal(it) ?? ''}`) : []});
  const urine = items.filter(it => it.cat === 'urine');
  if(urine.length) rows.push({label:'Urine', ...sum(urine), parts:urine.length > 1 ? urine.map(it => `${it.name} ${ioTotal(it) ?? ''}`) : [], color:urine.map(it => it.color).filter(Boolean).join(', '), irrigation:urine.some(it => it.irrigation)});
  for(const it of items.filter(it => it.cat === 'vb')) rows.push({label:it.name, ...sum([it]), parts:[], color:it.color || ''});
  for(const it of items.filter(it => it.cat === 'other' && !(ngDecomp && /\bNG\b/i.test(it.name)))) rows.push({label:it.name, ...sum([it]), parts:[]});
  return rows;
}

// ---------- surgeries ----------
function surgItems(s){
  return (S.settings.checklist || DEFAULT_CHECKLIST).filter(c => c.when === 'all' || (c.when === 'outpatient' && s.outpatient) || (c.when === 'anti' && s.anti));
}
// green = all done, orange = pending, red = overdue (past OP-3 and still incomplete)
function surgState(s){
  const items = surgItems(s);
  const done = items.filter(c => s.checks && s.checks[c.id]).length;
  const complete = done === items.length;
  const overdue = !complete && today() > addDays(s.date, -PREOP_DAYS) && today() <= s.date;
  return {done, total:items.length, complete, overdue, color: complete ? 'ok' : overdue ? 'late' : 'pend'};
}
function surgeriesOn(d, att){
  return Object.values(S.surgeries).filter(s => s.date === d && !s.cancelled && (!att || s.attending === att))
    .sort((a,b) => String(a.room).localeCompare(String(b.room), undefined, {numeric:true}) || (a.order||0) - (b.order||0));
}
const isRobot = proc => ROBOT_RE.test(proc || '');
function findSurgeryFor(mrn, adm){
  return Object.values(S.surgeries).filter(s => s.mrn === mrn && !s.cancelled && (!adm || s.date >= addDays(adm, -1)))
    .sort((a,b) => a.date.localeCompare(b.date))[0] || null;
}
// On admission: the booked surgery fills in the dx and surgery date.
function linkSurgery(p){
  const s = findSurgeryFor(p.mrn, p.adm || p.plannedAdm); if(!s) return null;
  if(!p.opDate || p.surgId === s.id) p.opDate = s.date;
  if(!p.short && !p.dx){ p.short = s.proc; p.dx = s.proc; }
  if(s.anti && !(p.anti || []).length) p.anti = [{drug:s.anti, holdDays:null}];
  if(!p.name && s.name) p.name = s.name;
  p.surgId = s.id;
  return s;
}
function linkedSurgery(p){ return (p.surgId && S.surgeries[p.surgId]) || findSurgeryFor(p.mrn, p.adm || p.plannedAdm); }
function setSurgeryDate(s, date){
  s.date = date;
  for(const p of Object.values(S.patients)) if(p.surgId === s.id) p.opDate = date;
}
// Month-start paste: "11/4 OR8 6012345 陳ＯＯ RARP 門診 aspirin", with attending code lines.
function parseORPaste(text, ref){
  const out = []; let att = '', date = '';
  const procs = S.settings.procedures || DEFAULT_PROCS;
  for(const raw of String(text).split(/\r?\n/)){
    let l = raw.trim(); if(!l) continue;
    const a = l.match(ATT_LINE); if(a){ att = a[1].toUpperCase(); continue; }
    let m;
    if((m = l.match(/(\d{1,2})\/(\d{1,2})/))){ date = mdToYmd(m[1], m[2], ref); l = l.replace(m[0], ' '); }
    let room = '';
    if((m = l.match(/(?:\bOR\s*#?|房\s*)(\d{1,3})\b|\b(\d{1,3})\s*房/i))){ room = m[1] || m[2]; l = l.replace(m[0], ' '); }
    let mrn = '';
    if((m = l.match(/\b(\d{6,9})\b/))){ mrn = m[1]; l = l.replace(m[0], ' '); }
    const outpatient = /門診|OPD|日間/i.test(l); l = l.replace(/門診手術|門診|OPD|日間/gi, ' ');
    const anti = findAnti(l)[0]; if(anti) l = l.replace((ANTI.find(x => x[0] === anti.drug) || [])[1], ' ');
    let name = '';
    if((m = l.match(/[一-鿿Ｏ○]{2,4}/))){ name = m[0]; l = l.replace(m[0], ' '); }
    l = l.replace(/\s+/g, ' ').trim();
    const known = procs.find(p => new RegExp('(^|\\s)' + p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\s|$)', 'i').test(l));
    const proc = known || l;
    if(!date || (!mrn && !name)) continue;
    out.push({id:uid(), mrn, name, date, attending:att, proc, room, outpatient, anti:anti ? anti.drug : null, checks:{}, note:''});
  }
  return out;
}
