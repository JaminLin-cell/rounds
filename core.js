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
const IVF_RATES = Array.from({length:15}, (_, i) => (i + 1) * 20);   // wheel: 20 … 300 mL/hr
const TUBES = ['Foley','VB(L)','VB(R)','JP','NG','DJ(L)','DJ(R)','PCN(L)','PCN(R)','Cystostomy'];
// Image orders, two steps: category, then items (multi). [item, text in the order]; contrast = +/- Contrast choice.
const IMAGE_CATS = [
  {k:'X光', items:[['CXR','CXR'],['KUB','KUB'],['Abdomen','Abdomen X-ray']]},
  {k:'Echo', items:[['Kidney','Kidney echo'],['Liver','Liver echo'],['RU','RU echo'],['TRUS','TRUS']]},
  {k:'CT', items:[['Brain'],['Chest'],['Abdomen']], contrast:true},
  {k:'MRI', items:[['Brain'],['Abdomen'],['Liver'],['Prostate']], contrast:true},
  {k:'麻評', items:[['2D','2D echo'],['Thallium','Thallium scan'],['肺功能','肺功能']]},
  {k:'其他', items:[['Bone scan'],['PET'],['Angio'],['Cystography'],['IVP']], other:true}
];
const ORDER_TUBES = ['Foley','NG','VB'];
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
const CARDS = [['dx','主診斷'],['status','Current status'],['preop','術前準備'],['tpr','TPR'],['io','I/O'],['labs','Lab'],['orders','Order'],['meds','用藥'],['board','留言板']];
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
function bedShort(b){
  const m = String(b||'').match(/^[A-Z]*?0*(\d+)([A-Z])(\d{4})([A-Z]?)$/i);
  if(!m) return b || '';
  const [, fl, wing, num, suf] = m;
  const bed = num.slice(0,2) === pad(fl) ? num.slice(2) : num;
  return `${fl}${wing.toUpperCase()}${bed}${suf.toUpperCase()}`;
}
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
  return {version:2, patients:{}, surgeries:{}, attendings:[], months:{}, icu:emptyIcu(), settings:{
    filter:'', mode:'uro', layout:CARDS.map(c => c[0]), hidden:[], procedures:[...DEFAULT_PROCS], rooms:[...DEFAULT_ROOMS],
    robotRooms:[...DEFAULT_ROBOT_ROOMS], checklist:DEFAULT_CHECKLIST.map(c => ({...c})), lastBackup:null
  }};
}
function emptyIcu(){ return {duties:{}, shifts:{}}; }
function emptyStatus(){ return {diet:null, ivf:null, tubes:[], exams:[], cultures:[], next:[]}; }
function migrate(s){
  if(!s || !s.patients) return emptyState();
  const base = emptyState();
  s.surgeries = s.surgeries || {};
  s.attendings = s.attendings || [];
  s.months = s.months || {};
  s.icu = {...emptyIcu(), ...(s.icu || {})};
  s.settings = {...base.settings, ...(s.settings || {})};
  s.settings.layout = s.settings.layout.filter(id => CARDS.some(c => c[0] === id));   // retired cards (e.g. 病程) drop out
  s.settings.hidden = (s.settings.hidden || []).filter(id => CARDS.some(c => c[0] === id));
  if(!s.settings.layout.includes('tpr')){ const i = s.settings.layout.indexOf('io'); s.settings.layout.splice(i < 0 ? s.settings.layout.length : i, 0, 'tpr'); }
  for(const c of CARDS) if(!s.settings.layout.includes(c[0])) s.settings.layout.push(c[0]);
  for(const p of Object.values(s.patients)){
    if(p.active === false && !p.dischargedOn && !p.planned) p.dischargedOn = p.lastSeen || today();
    if(p.planned && !p.adm && !p.plannedAdm) p.plannedAdm = p.opDate || today();
    delete p.active;
    p.short = stripHash(p.short); p.dx = stripHash(p.dx);
    p.status = {...emptyStatus(), ...(p.status || {})};
    p.todos = p.todos || []; p.labs = p.labs || {}; p.io = p.io || {}; p.meds = p.meds || []; p.abx = p.abx || {}; p.abxManual = p.abxManual || {}; p.history = p.history || [];
    p.tpr = p.tpr || []; p.labFlags = p.labFlags || {}; p.track = p.track || {}; p.board = p.board || [];
    p.course = p.course || []; p.plan = p.plan || []; p.flags = p.flags || []; p.pending = p.pending || []; p.locked = p.locked || [];
    delete p.rawNote;
    if(p.icu) p.icu = {...emptyPtIcu(), ...p.icu};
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
const LOCAL_SETTINGS = ['apiKey','lastBackup','lastSync','medsOpen','filter','mode'];   // stay on each device
let SNAP = null;   // item key -> JSON of the last saved version (null = not yet seen this session)
function syncItems(s){
  const m = {};
  for(const [k, p] of Object.entries(s.patients || {})) m['p:' + k] = p;
  for(const [k, x] of Object.entries(s.surgeries || {})) m['s:' + k] = x;
  for(const [k, x] of Object.entries(s.months || {})) m['m:' + k] = x;
  if(s.icu){ m['i:duties'] = s.icu.duties || {}; for(const [k, x] of Object.entries(s.icu.shifts || {})) m['h:' + k] = x; }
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
  if(k[0] === 'h') return ((s.icu || {}).shifts || {})[id];
  if(k === 'i:duties') return (s.icu || {}).duties;
  if(k === 'c:settings') return syncItems(s)['c:settings'];
}
function setItem(s, k, v){
  const id = k.slice(2);
  const box = k[0] === 'p' ? 'patients' : k[0] === 's' ? 'surgeries' : k[0] === 'm' ? 'months' : null;
  if(box){ if(v === undefined) delete s[box][id]; else s[box][id] = v; return; }
  if(k[0] === 'h' || k === 'i:duties') s.icu = s.icu || emptyIcu();
  if(k[0] === 'h'){ if(v === undefined) delete s.icu.shifts[id]; else s.icu.shifts[id] = v; return; }
  if(k === 'i:duties'){ s.icu.duties = v || {}; return; }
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
    .sort((a,b) => attOrder(a) - attOrder(b) || String(a.bed||'~').localeCompare(String(b.bed||'~')));
}
// Has (or had, or will have) a stay on the urology list; a patient seen only in ICU mode does not.
const isUroPatient = p => !!(p.adm || p.planned || p.plannedAdm || (p.history || []).length || String(p.mrn).startsWith('tmp-'));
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

// opts.att: attending for a paste without code lines (e.g. taken from the file name "MA4770 Patient list.txt")
// opts.icu: also keep each med's original text (raw) and the [到期] mark (exp), for the ICU auto-fill.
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
    const isMed = cur.tail ? !!(m && MED_HINT.test(line)) : !!m || (cur.meds.length > 0 && looksLikeMed(line));
    if(!isMed){ cur.notes.push(raw); if(cur.meds.length) cur.tail = true; continue; }
    const name = m ? m[1] : line;
    const med = {n:cleanMed(name), d:m?fmtDose(m[2],m[3]):'', f:m?m[4].toUpperCase():'', own:/自備藥/.test(name), abx:isAbx(name)};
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
    course:[], plan:[], flags:[], pending:[], locked:[], preEval:'', inferred:false, noteHash:null});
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
// Lines starting with a bed number add info to patients already on today's list ("3F21A Hx: DM").
function parseSupplement(text){
  const groups = []; let cur = null;
  for(const raw of String(text).split(/\r?\n/)){
    const m = raw.trim().match(/^([A-Z]?\d{1,2}[FG]\d{2,4}[A-Z]?)\s*[:：]?\s*(.*)$/i);
    if(m){ cur = {bed:m[1].toUpperCase(), lines:m[2] ? [m[2]] : []}; groups.push(cur); continue; }
    if(cur) cur.lines.push(raw);
  }
  const pts = patientsOn(today(), '');
  return groups.map(g => ({...g, patient: pts.find(p => bedShort(p.bed).toUpperCase() === bedShort(g.bed).toUpperCase() || String(p.bed).toUpperCase() === g.bed) || null}));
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
      const prev = st.ivf && st.ivf.v;
      queueNext(st, {kind:'ivf', v:data.v === 'DC' ? null : data.v}, d);
      if(data.v === 'DC'){ t = prev ? `DC IVF (${prev})` : 'DC IVF'; break; }
      const pm = prev && prev.match(/^(.*?)\s*(\d+)$/), nm = data.v.match(/^(.*?)\s*(\d+)$/);
      t = 'IVF ' + (pm && nm && pm[1] === nm[1] ? `${prev} → ${nm[2]}` : prev ? `${prev} → ${data.v}` : data.v); break;
    }
    case 'lab': t = data.rep ? `${data.set} ${data.label}` : `${data.set} on ${data.label} (${md(data.due)})`; break;
    case 'exam': {
      const e = {id:uid(), text:data.text, date:data.date || null, time:data.time || null};
      st.exams.push(e);
      t = 'Arrange ' + data.text; break;
    }
    case 'tubeOut': queueNext(st, {kind:'tubeOut', name:data.name}, d); t = `remove ${data.name}`; break;
    case 'tubeIn': queueNext(st, {kind:'tubeIn', name:data.name}, d); t = `on ${data.name}`; break;
    case 'drugAdd': t = `Add ${data.name}${data.self ? '（自費）' : ''}`; break;
    case 'drugDC': t = `DC ${data.name}`; break;
    case 'consult': t = `Consult ${data.dept}`; break;
    case 'mbd': p.mbd = data.date; t = `MBD ${md(data.date)}${data.label ? `（${data.label}）` : ''}`; break;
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
function examWhen(e, d){
  if(!e.date) return '未排';
  const tm = e.time ? ' ' + e.time : '';
  return e.date === d ? '今天' + tm : e.date === addDays(d, 1) ? `明天 ${md(e.date)}${tm}` : `${md(e.date)}（${wd(e.date)}）${tm}`;
}
// "0800" / "800" / "8:00" -> "08:00"; anything else -> null
function normTime(v){
  const m = String(v || '').trim().match(/^(\d{1,2})[:：]?(\d{2})$/); if(!m) return null;
  const h = +m[1], mi = +m[2]; return h < 24 && mi < 60 ? `${pad(h)}:${pad(mi)}` : null;
}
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
const hasFever = (p, d) => { const w = tprWorst(tprWindow(p, d)); return !!(w.T && w.T.T >= 38); };

// ---------- I/O merge from HIS photos ----------
// src 'chart' = 生命徵象圖表 (攝入/排出 by category and shift), 'detail' = 攝入排出細項 (named items, one shift per photo).
// When a day has chart rows they are the source of the totals; detail drains are shown on their own rows.
const DRAIN_RE = /VB|JP|drain|pigtail|hemovac|引流|PCN|cystostomy|nephrostomy|NG\b/i;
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

// ---------- follow-up marks on the list: I/O, Lab, 燒, 影, 病理, 會 ----------
const TRACK = [['io','I/O'],['lab','Lab'],['fever','燒'],['img','影'],['path','病理'],['consult','會']];
const TUBE_IO_RE = /VB|JP|Foley|NG|PCN|pigtail|cystostomy|drain|hemovac/i;
const visibleExams = (p, d) => ((p.status || {}).exams || []).filter(e => !e.date || e.date >= addDays(d, -1));
// Each mark: shown (grey) when the rule or a manual "追蹤" says so; red when it needs doing today.
function trackFlags(p, d){
  const t = today(), tr = p.track || {}, st = p.status || {};
  const undone = kind => (p.todos || []).filter(x => x.kind === kind && !x.done);
  const auto = {
    io: [(st.tubes || []).some(tb => TUBE_IO_RE.test(tb.name)) || !!(p.io || {})[addDays(d, -1)], d === t && p.ioSeen !== t],
    lab: [undone('lab').length > 0, labDue(p, d).length > 0],
    fever: [hasFever(p, d), true],
    img: [visibleExams(p, d).length > 0, visibleExams(p, d).some(e => e.date && (e.date === d || (d === t && e.date < d)))],
    path: [!!p.opDate && !isPending(p) && d >= p.opDate && p.pathDone !== p.opDate, !!p.opDate && dayDiff(p.opDate, d) >= 3],
    consult: [undone('consult').length > 0, false]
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
function mbdOptions(t){ return [['今出', t], ['明出', addDays(t, 1)], ['後出', addDays(t, 2)], ['W6', nextWeekday(t, 6)], ['W7', nextWeekday(t, 7)]]; }
// RTC: Monday–Friday of next week
function nextWeekDays(t){
  const mon = addDays(t, 7 - ((new Date(t+'T00:00').getDay() + 6) % 7));
  return [0,1,2,3,4].map(i => addDays(mon, i));
}
// wheel start from the current rate ("NS 80" -> 80), snapped to 20s; 60 when there is none
const nearestRate = v => { const m = String(v || '').match(/(\d+)\s*$/); const n = m ? +m[1] : 0; return n ? Math.min(300, Math.max(20, Math.round(n / 20) * 20)) : 60; };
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
}
// Lab frequencies: Q1.4 = every Monday and Thursday
const LAB_FREQ = {'Q1.4':[1,4]};
// first day after `after` that falls on one of the weekdays (1 = Mon … 7 = Sun)
function nextRep(days, after){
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
    case 'ivf': st.ivf = !v || v === 'DC' ? null : st.ivf && st.ivf.v === v ? st.ivf : {v, since:d}; break;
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
  for(const p of patientsOn(d, '')) for(const x of p.todos || [])
    if(x.due && !x.done && (x.due === d || (d === today() && x.due < d))) out.push({p, x});
  return out;
}
function dischargeMeds(p){ return (p.meds || []).filter(m => !m.own); }
function antiList(p){
  const list = [...(p.anti || [])];
  for(const a of findAnti([p.dx, p.hx].filter(Boolean).join('\n'))) if(!list.some(x => x.drug === a.drug)) list.push(a);
  for(const a of findAnti((p.meds || []).map(m => m.n).join('\n'))) if(!list.some(x => x.drug === a.drug)) list.push({...a, onMed:true});
  return list.map(a => {
    const days = a.holdDays ?? (ANTI.find(x => x[0] === a.drug) || [])[2] ?? null;
    return {...a, days, ref:a.holdDays == null, stop: p.opDate && days ? addDays(p.opDate, -days) : null};
  });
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

// ---------- ICU duty mode ----------
// A separate list for ICU duty shifts. ICU data lives in p.icu, never in p.adm / p.bed / p.meds,
// so ICU-only patients stay off the urology list and the urology import never discharges them,
// and an ICU import never touches a urology stay. Phx (p.hx), labs and sex are shared by MRN.
const ICU_TYPES = [['SIS','SI 支援'],['SI','SI']];
const ICU_BEDS = {
  SIS: ['2540','2541','2542','2543','2545','2546','2547','2548','2549','2550','2551','2552','2553','2555','2556'],
  SI: ['2557','2558','2559','2560','2561','2562','2563','2565','2566','2567','2568','2569','2570','2571']
};
const icuTypeName = t => (ICU_TYPES.find(x => x[0] === t) || [])[1] || '';
const icuBed = b => { const m = String(b || '').match(/(\d{4})[A-Z]?$/i); return m ? m[1] : ''; };   // S05A2541 -> 2541
const ICU_FIELDS = [['gcs','GCS'],['bp','BP'],['o2','O2'],['feeding','Feeding'],['ivf','IVF'],['abx','Abx'],['special','特別交班']];
const ICU_MED_FIELDS = ['bp','ivf','abx'];   // filled from the current meds
function emptyPtIcu(){ return {bed:'', fullBed:'', prevBed:'', since:'', out:null, lastSeen:'', adm:'', vs:'', cc:'', problems:[], hand:{}, events:{}, meds:[], medsPrev:null, medsDate:null}; }
const icuIn = p => !!(p && p.icu && p.icu.bed && !p.icu.out);
function icuCurrent(type){ const beds = ICU_BEDS[type] || []; return Object.values(S.patients).filter(p => icuIn(p) && beds.includes(p.icu.bed)); }
function icuSetDuty(d, type){ if(ICU_BEDS[type]) S.icu.duties[d] = type; else delete S.icu.duties[d]; }

// --- reading BP / IVF / Abx / anticoagulants from the current meds ---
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
// ONCE / STAT / PRN and [到期] items never count. Returns field texts plus the pressor list (for change tracking).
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

// --- per-shift fields: carried over from the last shift written ---
// What field f shows when shift d is opened:
//  now      written or confirmed during this shift
//  carry    the last value written (grey, "上次 11/29"); for BP / IVF / Abx only while the meds behind it are unchanged
//  changed  BP / IVF / Abx whose meds changed since then: the new value from the meds (標「用藥有變」); prev = the old text
//  auto     never written: the value from the meds (BP / IVF / Abx)
//  empty
function icuField(p, f, d){
  const ic = p.icu || emptyPtIcu(), h = (ic.hand || {})[f];
  const med = ICU_MED_FIELDS.includes(f), auto = med ? icuAuto(ic.meds)[f] : '';
  if(h && h.d === d) return {v:h.v, state:'now', since:d};
  if(h){
    if(med && (h.auto || '') !== auto) return {v:auto, state:'changed', since:h.d, prev:h.v};
    return {v:h.v, state:'carry', since:h.d};
  }
  if(auto) return {v:auto, state:'auto', since:null};
  return {v:'', state:'empty', since:null};
}
// Write (or with v undefined, confirm what is shown) field f for shift d. Remembers the meds-derived value
// at that moment, so a later shift can tell whether the meds changed.
function icuSetField(p, f, d, v){
  const ic = p.icu = {...emptyPtIcu(), ...(p.icu || {})};
  if(v === undefined) v = icuField(p, f, d).v;
  const rec = {v:String(v || '').trim(), d};
  if(ICU_MED_FIELDS.includes(f)) rec.auto = icuAuto(ic.meds)[f];
  ic.hand = {...ic.hand, [f]:rec};
}
// Problem list (#.) — kept across shifts.
function icuAddProblem(p, t){ t = String(t || '').replace(/^\s*#\.?\s*/, '').trim(); if(t) p.icu.problems.push({id:uid(), t}); }
function icuRemoveProblem(p, id){ p.icu.problems = p.icu.problems.filter(x => x.id !== id); }
function icuMoveProblem(p, id, dir){
  const a = p.icu.problems, i = a.findIndex(x => x.id === id), j = i + dir;
  if(i < 0 || j < 0 || j >= a.length) return;
  [a[i], a[j]] = [a[j], a[i]];
}
// Events during a shift; an event after midnight still belongs to the shift that started the day before.
function icuAddEvent(p, d, time, t){
  t = String(t || '').trim(); if(!t) return;
  const tm = String(time || '').replace(/[:：]/, '').trim();
  const list = p.icu.events[d] = p.icu.events[d] || [];
  list.push({id:uid(), time:/^\d{3,4}$/.test(tm) ? tm.padStart(4, '0') : '', t});
}
function icuRemoveEvent(p, d, id){
  const list = (p.icu.events[d] || []).filter(x => x.id !== id);
  if(list.length) p.icu.events[d] = list; else delete p.icu.events[d];
}

// --- import (separate from the urology import) ---
// Only patients in this shift's beds count. "Not on the list" = transferred out applies only to patients
// currently on the ICU list in this shift's beds: never to urology patients, never to the other shift's beds.
function planIcuImport(parsed, type){
  const beds = ICU_BEDS[type] || [];
  const pts = parsed.pts.filter(q => beds.includes(icuBed(q.bed)));
  const mrns = new Set(pts.map(q => q.mrn)), occ = new Set(pts.map(q => icuBed(q.bed)));
  return {type, pts,
    outside: parsed.pts.filter(q => !beds.includes(icuBed(q.bed))),
    newOnes: pts.filter(q => !icuIn(S.patients[q.mrn])),
    moved: pts.filter(q => { const p = S.patients[q.mrn]; return icuIn(p) && p.icu.bed !== icuBed(q.bed); }),
    out: icuCurrent(type).filter(p => !mrns.has(p.mrn)),
    empty: beds.filter(b => !occ.has(b))};
}
function applyIcuImport(plan, outMrns, d){
  d = d || today();
  for(const q of plan.pts){
    const p = S.patients[q.mrn] || (S.patients[q.mrn] = newPatient(q.mrn));
    const ic = p.icu = {...emptyPtIcu(), ...(p.icu || {})}, bed = icuBed(q.bed);
    if(!icuIn(p)){ ic.since = d; ic.out = null; ic.prevBed = ''; }
    else if(ic.bed !== bed){ ic.prevBed = ic.bed; ic.bedChangedOn = d; }
    Object.assign(ic, {bed, fullBed:q.bed, adm:q.adm, lastSeen:d});
    p.name = q.name; p.age = q.age;
    if(ic.medsDate !== d){ if(ic.medsDate) ic.medsPrev = ic.meds; ic.medsDate = d; }
    ic.meds = q.meds;
  }
  for(const mrn of outMrns || []){ const p = S.patients[mrn]; if(p && p.icu) p.icu.out = d; }
  // snapshot of this shift, for "since the last shift"
  const snap = {type:plan.type, beds:{}, pressors:{}, abx:{}};
  for(const q of plan.pts){
    const a = icuAuto(q.meds);
    snap.beds[icuBed(q.bed)] = q.mrn;
    snap.pressors[q.mrn] = a.pressors;
    snap.abx[q.mrn] = a.abx ? a.abx.split(', ') : [];
  }
  S.icu.shifts[d] = snap;
  const keepFrom = addDays(d, -120);
  for(const k of Object.keys(S.icu.shifts)) if(k < keepFrom) delete S.icu.shifts[k];
}

// The beds of shift d in order, with the patient in each (null = 空床); null when not on duty that day.
function icuRoster(d){
  const type = S.icu.duties[d]; if(!type) return null;
  const snap = S.icu.shifts[d], cur = icuCurrent(type);
  return ICU_BEDS[type].map(bed => {
    const mrn = snap && snap.type === type ? snap.beds[bed] : (cur.find(p => p.icu.bed === bed) || {}).mrn;
    return {bed, p:(mrn && S.patients[mrn]) || null};
  });
}
// Changes since the last imported shift of the same type (same beds).
function icuChanges(d){
  const cur = S.icu.shifts[d]; if(!cur) return null;
  const pd = Object.keys(S.icu.shifts).filter(k => k < d && S.icu.shifts[k].type === cur.type).sort().pop();
  if(!pd) return null;
  const prev = S.icu.shifts[pd];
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
