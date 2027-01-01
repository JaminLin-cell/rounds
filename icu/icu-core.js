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
const typeOfBed = b => Object.keys(ICU_BEDS).find(t => ICU_BEDS[t].includes(icuBed(b))) || '';
// Bedside fields, in the order of the handoff note. bp / ivf / abx are filled from the current meds.
const ICU_FIELDS = [['gcs','GCS'],['bp','BP'],['o2','O2'],['feeding','Feeding'],['ivf','IVF'],['abx','Abx'],['other','其他']];
const ICU_MED_FIELDS = ['bp','ivf','abx'];
const ICU_KEEP_DAYS = 120;   // shift snapshots and transferred-out patients older than this are dropped
// A shift runs overnight: before 07:00 still counts as the shift that started the day before.
function shiftDate(now){ const x = now ? new Date(now) : new Date(); if(TODAY_OVERRIDE) return TODAY_OVERRIDE; if(x.getHours() < 7) x.setDate(x.getDate() - 1); return ymd(x); }

// ---------- state ----------
const ABBR_DEFAULT = {betamycin:'Tazocin', norepinephrine:'Levophed', 'cal.':'Kalimate'};
let I = emptyIcuState();
function emptyIcuState(){ return {version:4, patients:{}, shifts:{}, abbr:{...ABBR_DEFAULT}, opts:{}, settings:{lastBackup:null, apiKey:''}}; }
function newIcuPatient(mrn){
  return {mrn, name:'', age:null, sex:'', bed:'', fullBed:'', prevBed:'', bedChangedOn:null, since:'', out:null, lastSeen:'', adm:'',
    headline:'', dnr:'', hx:'', items:[], curated:false, raw:[], rawSeen:[], rawNew:[],
    fields:{}, handoff:{}, meds:[], medsPrev:null, medsDate:null, vitals:[], rates:{}};
}
// v1 -> v2: problems/cc/hand/events become items/fields/handoff; duties are gone (the shift comes from the beds).
function migrateIcu(s){
  if(!s || !s.patients) return emptyIcuState();
  const base = emptyIcuState();
  s.shifts = s.shifts || {};
  s.abbr = {...base.abbr, ...(s.abbr || {})};
  s.opts = s.opts || {};
  s.settings = {...base.settings, ...(s.settings || {})};
  for(const [k, p0] of Object.entries(s.patients)){
    const p = {...newIcuPatient(k), ...p0};
    p.vitals = p.vitals || []; p.rates = p.rates || {};
    if(p0.problems && !p0.items){
      p.items = [...(p0.cc ? [{id:uid(), t:p0.cc, cc:true}] : []), ...p0.problems.map(x => ({id:x.id || uid(), t:x.t, cc:false}))];
      p.curated = p.items.length > 0 || !!p.hx;
    }
    if(p0.hand && !p0.fields){ p.fields = {...p0.hand}; if(p.fields.special){ p.fields.other = p.fields.special; delete p.fields.special; } }
    if(p0.events && !p0.handoff) for(const [d, ev] of Object.entries(p0.events)) p.handoff[d] = ev.map(e => (e.time ? e.time + ' ' : '') + e.t).join('. ');
    delete p.problems; delete p.cc; delete p.hand; delete p.events; delete p.vs;
    s.patients[k] = p;
  }
  delete s.duties;
  // v2 -> v3: history that came straight from the HIS text (nobody curated it, no raw lines marked as seen) is a draft
  // again, so the next paste refreshes it instead of listing every line as new; and BP / IVF / Abx are re-checked
  // against today's way of reading the meds, so a change in the app doesn't look like a change in the meds.
  const keepI = I; I = s;   // read the meds with this state's own drug names
  if((s.version || 1) < 3) for(const p of Object.values(s.patients)){
    if(!(p.rawSeen || []).length && !p.draft){
      p.curated = false; p.rawNew = [];
      if((p.raw || []).length){ const h = historyFromRawLines(p.raw); p.items = h.items; p.hx = h.hx; p.rawSeen = p.raw.map(x => normLine(x.t)); }
    }
    for(const f of ICU_MED_FIELDS) if(p.fields && p.fields[f]) p.fields[f] = {...p.fields[f], auto:icuAuto(p.meds)[f]};
  }
  // v3 -> v4: every duty starts fresh. A history curated on an earlier duty with new lines waiting follows the latest paste
  // (the old version is kept as prevHx for reference).
  if((s.version || 1) < 4) for(const p of Object.values(s.patients)) if(p.curated && (p.rawNew || []).length && !p.curatedOn) followLatestHistory(p);
  I = keepI;
  s.version = 4;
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

// ---------- meds ----------
// TeamPro lines are parsed by core.js; here they get the ICU reading:
//  * a continuous drip often has no frequency ("Norepinephrine … 4PC" + trailing spaces): f = 'CONT'
//  * a carrier fluid right after a drip ("Glucose 5% (in D5W 500ml run 14ml/hr)") is not IVF: its rate goes to the drip
//  * TPN is ordered as a daily ONCE and usually shows as [到期]: it still counts as current
const ICU_SKIP_FREQ = ['ONCE','STAT','PRN'];
const RE_TPN = /\btpn\b|parenteral nutrition|kabiven|oliclinomel/i;
const RE_EYE = /\boph\b|oph\.|eye drop|\beye\b/i;
const RE_TOPICAL = /\boint\b|ointment|cream|gauze|patch|orabase|zinc oxide|\bgel\b(?!.*susp)/i;
const RE_CARRIER = /^\s*(glucose|d5w|d5s|d10w|nacl|n\.?\/?s\b|normal saline|half-saline|sodium chloride)/i;
const CONT_DOSE = /^(.+?)\s+([\d.\/]+)\s*(PC|ML|MG|UN|IU|U|G|MCG|AMP|VI|BAG|BOT)\s*$/i;
function icuNormalizeMeds(meds){
  let last = null;
  for(const m of meds || []){
    if(!m.f && m.raw){ const c = m.raw.match(CONT_DOSE); if(c){ m.d = fmtDose(c[2], c[3]); m.f = 'CONT'; } }
    const paren = topParens(m.raw || '').find(x => /^\s*(in\s|for\s.*line)/i.test(x));
    if(RE_CARRIER.test(m.raw || m.n) && paren){
      m.carrier = true;
      if(last && !drugRecipe(last)) last.carrierRecipe = paren.replace(/^for\s.*line$/i, '').trim();
      continue;
    }
    last = m;
  }
  return meds;
}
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
// Strip pharmacy boilerplate from a (...) note.
const cleanNote = s => String(s || '')
  .replace(/\*?\s*照會感控醫師審核用藥之適當性?/g, '').replace(/\*?<請參考抗生素審核單[^>]*>/g, '')
  .replace(/\(?必須在開方\d+min內給藥\)?/g, '').replace(/\d+小時內給藥/g, '').replace(/\(?自費使用\)?/g, '')
  .replace(/病房常備藥/g, '').replace(/\s*-\s*$/, '').replace(/\blin\s+(D5W|D5S|NS|N\/S)/i, 'in $1')
  .replace(/\b(run|ivf|iv|drip)\s*[>≧]?\s*[\d.]+\s*(-\s*[\d.]+\s*)?(mins?|minutes?)\b/gi, '').replace(/\(?\bset as order\b\)?/gi, '').replace(/^\s*as order\s*$/i, '')
  .replace(/^\s*(run|set)\s+as\b.*$/i, '').replace(/\(?到期DC\)?/g, '')
  .replace(/\s{2,}/g, ' ').replace(/^[\s,;.:-]+|[\s,;.:-]+$/g, '').trim();
const RE_RECIPE = /\bin\s+(D5W|D5S|N\.?\/?S|L\/?R|\d+\s*ml)|\brun\b|\bdrip\b|as order|\bline\b|ml\/hr|c\.?c\/hr/i;
const RE_COURSE = /\btill\b|\buntil\b|\bsince\b|~|x\s*\d+\s*(days?|dose)|for shock|pulmonary edema|keep\b|then\b|\bq\d+h\s*\*|if\s+(hr|sbp)/i;
const notesOf = m => topParens(m.raw || '').map(x => ({raw:x, t:cleanNote(x)})).filter(x => x.t);
function drugRecipe(m){ return (notesOf(m).find(x => RE_RECIPE.test(x.t)) || {}).t || cleanNote(m.carrierRecipe || ''); }
function drugNote(m){ return drugRecipe(m) || (notesOf(m).find(x => RE_COURSE.test(x.t)) || {}).t || ''; }
const PRESSORS = [['norepinephrine',/norepinephrine|levophed/i],['vasopressin',/vasopressin|pitressin/i],['dopamine',/dopamine/i],
  ['dobutamine',/dobutamine/i],['epinephrine',/epinephrine|adrenaline|bosmin/i],['nicardipine',/nicardipine|perdipine/i],['nitroglycerin',/nitroglycerin|\bNTG\b|millisrol/i]];
const IVF_DRUGS = [['HTPN',/\btpn\b.*hepatic|hepatic.*\btpn\b/i],['TPN HN',/\btpn\s*hn\b/i],['TPN',RE_TPN],['Smoflipid',/smof|lipofundin/i],
  ['MTE',/m\.t\.e|trace element/i],['Essential amino acid',/essential amino/i],['Amino acid',/amino acid/i],['Taita No.4',/multi-electrolyte\s*no\.?\s*4|taita/i],
  ['KCl in D5S',/(potassium chloride|\bkcl\b).*\bD5S\b/i],['KCl in D5W',/(potassium chloride|\bkcl\b).*\bD5W\b/i],['1/2 NS',/half-saline|0\.45%/i],
  ['B-fluid',/b-?fluid/i],['D5S',/\bD5S\b|dextrose.*saline/i],['D5W',/\bD5W\b/i],['L/R',/\bL\/?R\b|lactated ringer|ringer'?s? lactate/i],
  ['N/S',/\bN\/S\b|\bNS\b|normal saline|sodium chloride 0\.9|nacl 0\.9/i]];
const IVF_ORDER = ['Taita No.4','L/R','N/S','1/2 NS','D5S','D5W','KCl in D5S','KCl in D5W','B-fluid','HTPN','TPN HN','TPN','Amino acid','Essential amino acid','Smoflipid','MTE'];
// Groups for the meds card, in bedside order. The first match wins; 'key' groups make up the 重點藥物 line.
const MED_GROUPS = [
  ['bp','升壓／血管活性', m => !!pressorOf(m)],
  ['sed','鎮靜止痛', m => /fentanyl|midazolam|propofol|dexmedetomidine|precedex|ketamine|lorazepam|haloperidol|quetiapine|alprazolam/i.test(m.n), 'key'],
  ['abx','抗生素／抗黴菌／抗病毒', m => m.abx || /acyclovir|ganciclovir|oseltamivir|caspofungin|amphotericin|posaconazole/i.test(m.n)],
  ['anti','抗凝／抗血小板', m => /heparin|warfarin|clopidogrel|apixaban|rivaroxaban|edoxaban|dabigatran|enoxaparin|aspirin|cilostazol|ticagrelor/i.test(m.n) && !/lock|flush/i.test(m.raw || ''), 'key'],
  ['gi','止血／GI', m => /somatostatin|octreotide|tranexamic|vitamin k|sucralfate/i.test(m.n) || (/prazole/i.test(m.n) && /vial|amp|ivf/i.test(m.raw || m.n)), 'key'],
  ['diur','利尿／白蛋白', m => /furosemide|bumetanide|spironolactone|acetazolamide|mannitol|albumin|lasix/i.test(m.n), 'key'],
  ['ster','類固醇', m => /hydrocortisone|dexamethasone|methylprednisolone|prednisolone|solu-?cortef/i.test(m.n), 'key'],
  ['ins','胰島素', m => /insulin|lantus|glargine|actrapid/i.test(m.n), 'key'],
  ['neuro','抗癲癇', m => /levetiracetam|lacosamide|valpro|phenytoin|keppra|topiramate/i.test(m.n), 'key'],
  ['card','心律／心臟', m => /amiodarone|digoxin|midodrine|atropine|sildenafil|isosorbide/i.test(m.n), 'key'],
  ['other','其他重點', m => /terlipressin|darbepoetin|epoetin|polystyrene|kalimate|lactulose|irrigation|entecavir|tenofovir/i.test(m.n), 'key'],
  ['ivf','輸液營養', m => !!IVF_DRUGS.find(x => x[1].test(m.n))],
  ['chronic','慢性口服／其他', () => true]
];
const pressorOf = m => (PRESSORS.find(x => x[1].test(m.n)) || [])[0];
const medKey = m => String(m.n || '').replace(/^[\s(（\[]+/, '').split(/[\s(（,/]/)[0].toLowerCase();
function medName(m){
  const k = medKey(m);
  if(I.abbr[k]) return I.abbr[k];
  if(/insulin glargine|lantus/i.test(m.n)) return 'Lantus';
  if(/regular.*insulin|actrapid/i.test(m.n)) return ['IRRE','CONT'].includes(m.f) ? 'RI line' : 'RI';
  if(/^\(?amoxycillin/i.test(m.n)) return 'Augmentin';
  const SHORT = [[/potassium chloride/i,'KCl'],[/calcium gluconate/i,'Ca gluconate'],[/sodium bicarbonate/i,'NaHCO3'],[/magnesium sulfate/i,'MgSO4'],
    [/glucose\s*50%/i,'G50'],[/irrigation/i,'N/S irrigation'],[/vitamin k/i,'Vit K1'],[/tranexamic/i,'TXA'],[/ursodeoxycholic/i,'UDCA']];
  const sh = SHORT.find(x => x[0].test(m.n) && !/\bD5[SW]\b/i.test(m.n)); if(sh) return sh[1];
  if(/\bas\s+(\w+)\s+line\b|heparin line/i.test(m.raw || '') && !pressorOf(m)){ const w = String(m.n).split(/[\s(（,/]/)[0]; return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() + ' line'; }
  const iv = IVF_DRUGS.find(x => x[1].test(m.n)); if(iv && !m.abx) return iv[0];
  const w = String(m.n || '').replace(/^[\s(（\[]+/, '').split(/[\s(（,/]/)[0];
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}
const SCHEDULED = f => f && !['ONCE','STAT','PRN','IRRE','CONT'].includes(f);
function medLabel(m, detail){
  const parts = [medName(m) + (/prazole/i.test(m.n) && /vial|amp/i.test(m.raw || '') ? ' IV' : '')];
  const note = drugNote(m);
  if(/UN$/i.test(m.d || '') && SCHEDULED(m.f)) parts.push(m.d.replace(/un$/i, 'U'));
  else if(detail && /[a-z]/i.test(m.d || '') && SCHEDULED(m.f)) parts.push(m.d);
  if(SCHEDULED(m.f) && (detail || !['QD'].includes(m.f) || /UN$/i.test(m.d || ''))) parts.push(m.f);
  if(note) parts.push(/^(in|run|drip|for|till|until|since|keep|then|x)\b/i.test(note) ? note : `(${note})`);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}
// What a med is: 'active', 'temp' (今日臨時), 'eye', 'topical', 'hidden' (PRN / expired / carrier).
function medKind(m){
  if(m.carrier) return 'hidden';
  if(RE_TPN.test(m.n) || RE_TPN.test(m.raw || '')) return 'active';
  if(m.exp || /^\[到期\]/.test(m.raw || '')) return 'hidden';
  if(RE_EYE.test(m.raw || m.n)) return 'eye';
  if(RE_TOPICAL.test(m.raw || m.n)) return 'topical';
  if(m.f === 'PRN') return 'hidden';
  if(m.f === 'ONCE' || m.f === 'STAT') return 'temp';
  return 'active';
}
const groupOf = m => MED_GROUPS.find(g => g[2](m));
// Everything the bed page and the handoff note show about meds.
function icuMeds(meds){
  meds = icuNormalizeMeds(meds || []);
  const groups = {}, eye = [], temp = {}, act = [];
  let topical = 0, hidden = 0;
  for(const m of meds){
    const k = medKind(m);
    if(k === 'hidden'){ hidden++; continue; }
    if(k === 'topical'){ topical++; continue; }
    if(k === 'eye'){ eye.push(m); continue; }
    if(k === 'temp'){ const n = medName(m); temp[n] = (temp[n] || 0) + 1; continue; }
    act.push(m);
    const g = groupOf(m)[0];
    (groups[g] = groups[g] || []).push(m);
  }
  const uniq = list => { const seen = new Set(); return list.filter(m => { const n = medName(m); if(seen.has(n)) return false; seen.add(n); return true; }); };
  for(const g of Object.keys(groups)) groups[g] = uniq(groups[g]);
  const bp = (groups.bp || []).filter(m => !/nicardipine|nitroglycerin/.test(pressorOf(m)) || ['IRRE','CONT'].includes(m.f));
  const auto = {
    bp: bp.map(m => [medName(m), drugRecipe(m)].filter(Boolean).join(' ')).join(' + '),
    ivf: [...(groups.ivf || [])].sort((a, b) => IVF_ORDER.indexOf(medName(a)) - IVF_ORDER.indexOf(medName(b))).map(m => { const r = drugRecipe(m); return [medName(m), /run|drip|ml\/hr|hrs?\b/i.test(r) ? (/^(run|drip)/i.test(r) ? r : `(${r})`) : ''].filter(Boolean).join(' '); }).join(', '),
    abx: (groups.abx || []).map(m => [medName(m), /^(QOD|Q2D|Q3D|QW)$/.test(m.f) ? m.f : '', /drip\s*\d/i.test(drugNote(m)) ? `(${drugNote(m)})` : ''].filter(Boolean).join(' ')).join(' + ')
  };
  const key = MED_GROUPS.filter(g => g[3] === 'key').flatMap(g => groups[g[0]] || []).map(m => medLabel(m)).join(', ');
  const tempTxt = Object.entries(temp).map(([n, c]) => c > 1 ? `${n} x${c}` : n).join(', ');
  return {groups, auto, key, temp:tempTxt, eye:uniq(eye).map(m => medLabel(m)).join(', '), topical, hidden, active:act,
    pressors:bp.map(m => ({name:medName(m), recipe:drugRecipe(m)})), abxList:(groups.abx || []).map(medName)};
}
const icuAuto = meds => { const r = icuMeds(meds); return {...r.auto, pressors:r.pressors}; };
// ---------- bedside fields: each duty starts fresh ----------
// The shift being looked at. Fields and pump rates written on another day are only a reference ("上次"), not output.
let FIELD_D = null;
const fieldDay = () => FIELD_D || shiftDates().slice(-1)[0] || shiftDate();
//  set    written in this shift
//  auto   BP / IVF / Abx not written in this shift: from today's meds
//  empty
//  old = {v, d}: what was written on an earlier day, used only once the user confirms it
function icuField(p, f, d = fieldDay()){
  const h = (p.fields || {})[f], auto = ICU_MED_FIELDS.includes(f) ? icuAuto(p.meds)[f] : '';
  if(h && h.d === d) return {v:h.v, state:'set', since:h.d};
  const old = h && h.v ? {v:h.v, d:h.d} : null;
  return auto ? {v:auto, state:'auto', since:null, old} : {v:'', state:'empty', since:null, old};
}
function icuSetField(p, f, d, v){
  if(v === undefined) v = icuField(p, f, d).v;
  p.fields = {...p.fields, [f]:{v:String(v || '').trim(), d}};
}
// GCS from three taps: E 1-4, V 1-5 / E (intubated) / T (tracheostomy), M 1-6
const gcsText = (e, v, m) => `E${e || ''}V${v === 'E' ? 'e' : v || ''}M${m || ''}`;
function gcsParse(s){ const x = String(s || '').match(/E\s*:?\s*([1-4])?\s*V\s*:?\s*([1-5]|e|t)?\s*:?\s*M\s*:?\s*([1-6])?/i); return x ? {e:x[1] || '', v:(x[2] || '').toUpperCase(), m:x[3] || ''} : {e:'', v:'', m:''}; }

// ---------- history: one-line background, Phx, CC and #. items ----------
const normLine = s => String(s || '').toLowerCase().replace(/^[\s#.*•\-\d)、]+/, '').replace(/[^a-z0-9一-鿿]+/g, '');
function icuItemAdd(p, t, cc){ t = String(t || '').replace(/^\s*(#\s*\.?|cc\s*[:：])\s*/i, '').trim(); if(t) p.items.push({id:uid(), t, cc:!!cc}); }
function icuItemSet(p, id, patch){ const it = p.items.find(x => x.id === id); if(it) Object.assign(it, patch); }
function icuItemRemove(p, id){ p.items = p.items.filter(x => x.id !== id); }
function icuItemMove(p, id, dir){
  const a = p.items, i = a.findIndex(x => x.id === id), j = i + dir;
  if(i < 0 || j < 0 || j >= a.length) return;
  [a[i], a[j]] = [a[j], a[i]];
}
// From the raw HIS lines, before anyone has curated: problems as #., Underlying as Phx.
function historyFromRaw(q){
  return {items:(q.problems || []).map(t => ({id:uid(), t, cc:false})), hx:(q.hxItems || []).map(x => x.split('\n')[0]).join(', ')};
}
// The same, from stored raw lines.
function historyFromRawLines(raw){
  const items = [];
  for(const x of raw || []){ if(x.sec !== 'prob') continue; if(x.sub && items.length) items[items.length - 1].t += '\n- ' + x.t; else items.push({id:uid(), t:x.t, cc:false}); }
  return {items, hx:(raw || []).filter(x => x.sec === 'hx' && !x.sub).map(x => x.t).join(', ')};
}
// Raw lines of the HIS list, one entry per problem / sub-item / Phx item, for "tap to keep" and "what's new".
function rawLines(q){
  const out = [];
  for(const t of q.problems || []) for(const [i, l] of t.split('\n').entries()) out.push({t:l.replace(/^- /, ''), sub:i > 0, sec:'prob'});
  for(const t of q.hxItems || []) for(const [i, l] of t.split('\n').entries()) out.push({t:l.replace(/^\s*- /, ''), sub:i > 0, sec:'hx'});
  return out;
}
// Dates later than today in a text: probably a typo in the chart.
function futureDates(text, today){
  const y = +today.slice(0, 4), out = [];
  for(const m of String(text || '').matchAll(/\b(20\d\d)[\/\-.]?(\d{1,2})[\/\-.]?(\d{1,2})\b|\b(\d{1,2})\/(\d{1,2})\b/g)){
    const d = m[1] ? `${m[1]}-${pad(+m[2])}-${pad(+m[3])}` : `${y}-${pad(+m[4])}-${pad(+m[5])}`;
    if(+d.slice(5, 7) >= 1 && +d.slice(5, 7) <= 12 && d > today) out.push(m[0]);
  }
  return out;
}
function curateWith(p, draft){
  p.headline = draft.headline || p.headline;
  p.hx = draft.phx ?? p.hx;
  p.items = (draft.items || []).map(x => ({id:uid(), t:x.t, cc:!!x.cc}));
  if(draft.abx && !(p.fields || {}).abx) p.abxNote = draft.abx;
  p.curated = true; p.curatedOn = shiftDate();
  p.rawSeen = [...new Set([...(p.rawSeen || []), ...(p.raw || []).map(x => normLine(x.t))])];
  p.rawNew = [];
}
// A history curated on an earlier duty whose problem list has changed: start again from the latest paste.
function followLatestHistory(p){
  p.prevHx = {d:p.curatedOn || '', headline:p.headline, hx:p.hx, items:p.items};
  const h = historyFromRawLines(p.raw);
  Object.assign(p, {items:h.items, hx:h.hx, headline:'', curated:false, draft:false, rawNew:[], rawSeen:(p.raw || []).map(x => normLine(x.t))});
}
// The line that says what the patient is in for: the headline, else the CC or the first problem.
const headOf = p => p.headline || (((p.items || []).find(x => x.cc) || (p.items || [])[0] || {}).t || '').split('\n')[0];
function markRawSeen(p, lines){ p.rawSeen = [...new Set([...(p.rawSeen || []), ...lines.map(normLine)])]; p.rawNew = (p.rawNew || []).filter(l => !lines.map(normLine).includes(normLine(l.t))); }

// ---------- the ICU's own problem-list export ----------
// S05A2557   3100001甲美美    69女  20261117       (bed, MRN+name, age/sex, admission date; made-up example)
// # Main problem                                    -> problem
//   - sub-item                                      -> under the problem above
// [Underlying] / ＜Past history＞ ...                -> Phx items
// ●IVF  .<fluid and rate> ...   ●Diet : NPO          -> IVF / Feeding text
const HANDOFF_HEAD = /^\s*([A-Z]?\d{2}[A-Z]\d{4}[A-Z]?|\d{4})\s+(\d{5,10})\s*([^\d\s]\S*?)\s+(\d{1,3})\s*(男|女|M|F)(?:\s+(\d{4})[\/\-.]?(\d{1,2})[\/\-.]?(\d{1,2}))?\s*$/i;
const HANDOFF_HX = /^\s*[\[［＜<〈(（]\s*(underlying|past\s*history|past\s*hx|history|基礎疾病|過去病史)[^\]］＞>〉)）]*[\]］＞>〉)）]\s*[:：]?\s*$/i;
// The lines of one patient's problem list → problems (with sub-items), Phx items, IVF, feeding.
// A line starting with # / . / ● is always a new problem, even when indented (some lists indent every line).
function parseProblemLines(lines){
  const out = {problems:[], hxItems:[], ivf:[], feeding:''};
  let mode = 'prob', last = null;
  const clean = l => l.replace(/^(?:(?:#\s*\.?|\.|\*|•|●|-|\d+\s*[.)、](?!\d))\s*)+/, '').trim();
  for(const raw of lines){
    const line = raw.replace(/\s+$/, '');
    if(!line.trim()) continue;
    if(HANDOFF_HX.test(line)){ mode = 'hx'; last = null; continue; }
    const ivf = line.match(/^\s*●?\s*IVF\b\s*[:：]?\s*(.*)$/i);
    if(ivf){ mode = 'ivf'; last = null; if(ivf[1].trim()) out.ivf.push(clean(ivf[1])); continue; }
    const diet = line.match(/^\s*●?\s*(diet|飲食|feeding)\s*[:：]?\s*(.*)$/i);
    if(diet){ mode = 'prob'; last = null; out.feeding = diet[2].trim(); continue; }
    if(mode === 'ivf'){ if(/^\s*[.\-•*]/.test(line) || /^\s/.test(line)){ out.ivf.push(clean(line.trim())); continue; } mode = 'prob'; }
    const head = /^\s*(#|\.(?!\d)|●|•|\*)/.test(line);
    const indented = /^\s{2,}|^\t/.test(raw);
    const sub = last && !head && (indented || /^\s*-\s/.test(line) && !/^\s*-\s*\./.test(line) && mode === 'prob');
    const t = clean(line.trim());
    if(!t) continue;
    if(sub) last.sub.push(t);
    else { last = {t, sub:[]}; (mode === 'hx' ? out.hxItems : out.problems).push(last); }
  }
  out.problems = out.problems.map(x => [x.t, ...x.sub.map(s => '- ' + s)].join('\n'));
  out.hxItems = out.hxItems.map(x => [x.t, ...x.sub.map(s => '  - ' + s)].join('\n'));
  out.ivf = out.ivf.join('\n');
  return out;
}
function parseIcuHandoff(text){
  const pts = [], bad = [];
  let cur = null;
  for(const raw of String(text || '').replace(/\r/g, '').split('\n')){
    const h = raw.match(HANDOFF_HEAD);
    if(h){
      cur = {mrn:h[2], name:h[3], age:+h[4], sex:/男|M/i.test(h[5]) ? 'M' : 'F', bed:h[1].toUpperCase(),
        adm:h[6] ? `${h[6]}-${pad(+h[7])}-${pad(+h[8])}` : '', meds:[], notes:[], handoff:true, lines:[]};
      pts.push(cur); continue;
    }
    if(!raw.trim()) continue;
    if(!cur){ bad.push(raw.trimEnd()); continue; }
    cur.lines.push(raw);
  }
  for(const q of pts){ Object.assign(q, parseProblemLines(q.lines)); delete q.lines; }
  return {pts, bad};
}
// Either format, or both pasted together: TeamPro blocks give meds; problem-list blocks give the history.
// The problem list can also be typed or pasted right under a patient's TeamPro meds (as in the urology app):
// those lines come back as the block's notes and are read the same way.
function parseIcuText(text){
  text = String(text || '').replace(/\r/g, '').replace(/\n[ \t]*(\)[^\n]*)/g, '$1');   // a line broken before its ")" is one line
  const tp = parseTeamPro(text, {icu:true}), ho = parseIcuHandoff(text);
  for(const q of tp.pts){
    icuNormalizeMeds(q.meds);
    const pl = parseProblemLines(q.notes || []);
    if(pl.problems.length || pl.hxItems.length) Object.assign(q, {handoff:true}, pl);
  }
  if(!ho.pts.length) return tp;
  if(!tp.pts.length) return ho;
  const by = {}; for(const q of tp.pts) by[q.mrn] = q;
  const pts = [...tp.pts];
  for(const h of ho.pts){
    const q = by[h.mrn];
    if(q) Object.assign(q, {handoff:true, problems:h.problems, hxItems:h.hxItems, ivf:h.ivf, feeding:h.feeding, sex:q.sex || h.sex});
    else pts.push(h);
  }
  return {pts, bad:[]};
}

// ---------- import ----------
// The shift comes from the beds; "not on the list" = transferred out applies only to that shift's beds.
function shiftTypeOf(parsed){
  const n = {}; for(const q of parsed.pts){ const t = typeOfBed(q.bed); if(t) n[t] = (n[t] || 0) + 1; }
  return Object.keys(n).sort((a, b) => n[b] - n[a])[0] || '';
}
function planIcuImport(parsed, type){
  type = type || shiftTypeOf(parsed);
  const beds = ICU_BEDS[type] || [];
  const pts = parsed.pts.filter(q => beds.includes(icuBed(q.bed)));
  const mrns = new Set(pts.map(q => q.mrn)), occ = new Set(pts.map(q => icuBed(q.bed)));
  const hasList = pts.length > 0;
  return {type, pts,
    outside: parsed.pts.filter(q => !beds.includes(icuBed(q.bed))),
    newOnes: pts.filter(q => !icuIn(I.patients[q.mrn])),
    moved: pts.filter(q => { const p = I.patients[q.mrn]; return icuIn(p) && p.bed !== icuBed(q.bed); }),
    out: hasList ? icuCurrent(type).filter(p => !mrns.has(p.mrn)) : [],
    empty: beds.filter(b => !occ.has(b)),
    meds: pts.some(q => q.meds.length), history: pts.some(q => q.handoff)};
}
function applyIcuImport(plan, outMrns, d){
  d = d || shiftDate();
  for(const q of plan.pts){
    const p = I.patients[q.mrn] = Object.assign(I.patients[q.mrn] || {}, {...newIcuPatient(q.mrn), ...(I.patients[q.mrn] || {})}), bed = icuBed(q.bed);
    if(!icuIn(p)){ p.since = d; p.out = null; p.prevBed = ''; p.bedChangedOn = null; }
    else if(p.bed !== bed){ p.prevBed = p.bed; p.bedChangedOn = d; }
    Object.assign(p, {bed, fullBed:q.bed, name:q.name, age:q.age, lastSeen:d});
    if(q.adm) p.adm = q.adm;
    if(q.sex && !p.sex) p.sex = q.sex;
    if(!q.handoff || q.meds.length){   // the problem-list export has no meds: keep the last TeamPro meds
      if(p.medsDate !== d){ if(p.medsDate) p.medsPrev = p.meds; p.medsDate = d; }
      p.meds = q.meds;
    }
    if(q.handoff){
      p.raw = rawLines(q);
      if(p.curated && (p.curatedOn || '') !== d){   // curated on an earlier duty: if the list changed, follow this paste
        const seen = new Set(p.rawSeen || []);
        if(p.raw.some(x => !seen.has(normLine(x.t)))) followLatestHistory(p);
      }
      if(!p.curated){   // nobody has curated it yet: it simply follows the latest HIS text
        const h = historyFromRaw(q); p.items = h.items; p.hx = h.hx;
        p.rawSeen = p.raw.map(x => normLine(x.t)); p.rawNew = [];
      } else {
        const seen = new Set(p.rawSeen || []);
        const fresh = p.raw.filter(x => !seen.has(normLine(x.t)));
        const known = new Set((p.rawNew || []).map(x => normLine(x.t)));
        p.rawNew = [...(p.rawNew || []), ...fresh.filter(x => !known.has(normLine(x.t)))];
      }
      if(q.ivf && icuField(p, 'ivf', d).state !== 'set') icuSetField(p, 'ivf', d, q.ivf);
      if(q.feeding && icuField(p, 'feeding', d).state !== 'set') icuSetField(p, 'feeding', d, q.feeding);
    }
  }
  for(const mrn of outMrns || []){ const p = I.patients[mrn]; if(p) p.out = d; }
  // snapshot of this shift (merged with an earlier import of the same shift)
  const prev = I.shifts[d] && I.shifts[d].type === plan.type ? I.shifts[d] : null;
  const snap = {type:plan.type, beds:{}, pressors:{}, abx:{}};
  if(prev && !(outMrns || []).length && plan.pts.length < Object.keys(prev.beds).length) Object.assign(snap.beds, prev.beds);
  for(const q of plan.pts){
    const m = icuMeds(I.patients[q.mrn].meds);
    snap.beds[icuBed(q.bed)] = q.mrn;
    snap.pressors[q.mrn] = m.pressors.map(x => ({name:x.name, recipe:x.recipe}));
    snap.abx[q.mrn] = m.abxList;
  }
  for(const [b, mrn] of Object.entries(snap.beds)) if(!(mrn in snap.abx) && prev){ snap.abx[mrn] = prev.abx[mrn] || []; snap.pressors[mrn] = prev.pressors[mrn] || []; }
  for(const mrn of outMrns || []) for(const [b, x] of Object.entries(snap.beds)) if(x === mrn) delete snap.beds[b];
  I.shifts[d] = snap;
  const keepFrom = addDays(d, -ICU_KEEP_DAYS);
  for(const k of Object.keys(I.shifts)) if(k < keepFrom) delete I.shifts[k];
  for(const p of Object.values(I.patients)) if(p.out && p.out < keepFrom) delete I.patients[p.mrn];
}

// ---------- shifts ----------
const shiftDates = () => Object.keys(I.shifts).sort();
// The beds of shift d in order, with the patient in each (null = 空床).
function icuRoster(d){
  const snap = I.shifts[d]; if(!snap) return null;
  return ICU_BEDS[snap.type].map(bed => { const mrn = snap.beds[bed]; return {bed, p:(mrn && I.patients[mrn]) || null}; });
}
// Changes since the last imported shift of the same type (same beds).
// ---------- the two outputs ----------
const sexAge = p => `${p.age ?? ''}${p.sex || ''}`;
// One bed in the handoff-note format.
function bedNote(p, opts){
  const L = [`[${p.bed}] ${sexAge(p)} ${p.name}${p.headline ? '  ' + p.headline : ''}`];
  if(p.dnr) L.push(`***${p.dnr}`);
  if(p.hx) L.push(`Phx: ${p.hx}`);
  const cc = p.items.filter(x => x.cc), pr = p.items.filter(x => !x.cc);
  if(cc.length) L.push(`CC: ${cc.map(x => x.t).join('\n')}`);
  for(const x of pr) L.push(`#. ${x.t}`);
  const m = icuMeds(p.meds);
  const vs = opts && opts.d ? vsLine(p, opts.d) : null;
  if(vs && !vs.old) L.push(`V/S: ${vs.text} (${vs.at})`);
  for(const [f, label] of ICU_FIELDS){
    const v = fieldOut(p, f, opts && opts.d).v;
    if(f === 'bp' && !v) continue;
    if(f === 'other'){ if(v) L.push(v); continue; }
    if(v || (opts && opts.blanks)) L.push(`${label}: ${v}`);
  }
  const cu = culturesLine(p, opts && opts.d); if(cu) L.push(`Culture: ${cu}`);
  const key = keyWithRates(p, opts && opts.d); if(key) L.push(`重點藥物: ${key}`);
  if(m.eye && !(opts && opts.handoff)) L.push(`眼藥: ${m.eye}`);
  if(m.temp) L.push(`今日臨時: ${m.temp}`);
  return L.join('\n');
}
function fullNote(d){
  const r = icuRoster(d) || [];
  return `<${d.replace(/-/g, '')} Update>\n\n` + r.map(x => x.p ? bedNote(x.p, {blanks:true, d}) : `[${x.bed}] 空床`).join('\n\n') + '\n';
}
// The TeamPro handoff: one entry per occupied bed; beds with nothing written say Stationary condition.
const defaultHandoff = () => 'Stationary condition';
// Which beds go to the next shift in full: chosen per shift (short by default).
function handoffFull(p, d){ return !!(p.hoFull || {})[d]; }
function setHandoffFull(p, d, on){ p.hoFull = {...(p.hoFull || {}), [d]:!!on}; }
function handoffLine(p, d, full = handoffFull(p, d)){
  const own = (p.handoff || {})[d];
  return own && own.trim() ? own.trim() : defaultHandoff();
}
// In bed order; a bed in full is its handoff line, then its note (no blank fields, no eye drops), set off by blank lines.
function teamProText(d){
  const out = [];
  for(const x of (icuRoster(d) || []).filter(x => x.p)){
    const full = handoffFull(x.p, d), line = `${x.bed} ${handoffLine(x.p, d, full)}`;
    if(!full){ out.push(line); continue; }
    if(out.length && out[out.length - 1] !== '') out.push('');
    out.push(line, bedNote(x.p, {d, handoff:true}), '');
  }
  while(out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}
// Edited TeamPro text back into each bed's entry (lines that don't start with a bed number continue the bed above).
function saveTeamProText(d, text){
  const r = icuRoster(d) || [], byBed = {}; let cur = null;
  for(const line of String(text || '').split('\n')){
    const m = line.match(/^\s*(\d{4})\s+(.*)$/);
    if(m && r.some(x => x.bed === m[1] && x.p)){ cur = m[1]; byBed[cur] = [m[2]]; }
    else if(/^\s*\[\d{4}\]/.test(line)) cur = null;   // a bed's full note: not part of its handoff entry
    else if(cur && line.trim()) byBed[cur].push(line);
  }
  for(const x of r){
    if(!x.p || !(x.bed in byBed)) continue;
    const t = byBed[x.bed].join('\n').trim();
    if(t === defaultHandoff()) delete x.p.handoff[d]; else x.p.handoff = {...x.p.handoff, [d]:t};
  }
}

// ---------- Claude: draft the history in the user's style ----------
const HX_SCHEMA = {type:'object', additionalProperties:false, required:['headline','phx','items','abx','warnings'], properties:{
  headline:{type:'string'}, phx:{type:'string'},
  items:{type:'array', items:{type:'object', additionalProperties:false, required:['t','cc'], properties:{t:{type:'string'}, cc:{type:'boolean'}}}},
  abx:{type:'string'}, warnings:{type:'array', items:{type:'string'}}}};
const HX_SYSTEM = `You rewrite an ICU patient's problem list, copied from the hospital system (HIS), into a surgical resident's own concise handoff style. The HIS text is messy and sometimes wrong.

Output fields:
- headline: one short background phrase shown after age/sex/name. A cancer with stage if there is one (e.g. "Sigmoid colon CA, stage IV", "GEJ CA s/p esophagectomy (03/09)"); otherwise the main diagnosis of this admission. For dialysis patients add the schedule ("ESRD on HD QW135").
- phx: underlying diseases on ONE line, comma-separated, abbreviated: "CAD s/p stent, CKD3, DM, HTN, gout". Old cancers / operations: disease + "post OP" or short procedure + year ("breast CA post OP in 2017", "rectal CA s/p LAR in 2019"). Drop locations and details of old problems ("old stroke", not its lobes). Empty string if none.
- items: the problems of this admission, each {t, cc}.
  * cc=true for the chief complaint: the main SURGICAL disease and its operation that this admission is about (e.g. a hip fracture s/p hemiarthroplasty, a colon CA s/p hemicolectomy). Usually exactly one. For a non-surgical patient, the main reason for admission.
  * cc=false for active problems (complications, infections, respiratory failure, bleeding...).
  * Every procedure must be kept, written "<problem> s/p <procedure> on MM/DD". Several procedures for one problem go on following lines starting with "  - s/p ... on MM/DD". Procedures done on the same day may be joined with " + ", keeping only the main 1-2 ("s/p I&D + T-loop on 11/29").
  * Culture results go right after their problem: "HAP, Sp/C: CR-PsA (12/06)", "Urosepsis, B/C: E. coli".
  * Drop narrative findings ("Clear mucus lake and no bleeder" -> ", no bleeder"), sizes, doses, ETT size, classification grades.
- abx: antibiotic courses mentioned inside the problem list, moved out of it ("Tazocin (12/05-) + Teico (12/07-)"); empty string if none.
- warnings: things that look wrong in the HIS text, in Traditional Chinese, e.g. a date after today. Do not flag procedures dated before the admission date (often done in the ED).

Style: fix spelling mistakes. Abbreviate: carcinoma/adenocarcinoma -> CA, right/left -> Rt'/Lt', loop colostomy -> T-loop, s/p, fracture stays "fracture". Dates of the current year as MM/DD; earlier years keep the year. English only (Chinese is fine where the source uses it). Never invent anything that is not in the source.`;
// Two made-up examples (no real patient) showing the style.
const HX_EXAMPLES = [
  {raw:`. Pneumonia with Klebsiella pneumonia in Sp/cul on 5/16
. Acute respiratory failure, s/p ETT + MV on 2026/05/12
. Upper GI bleeding, complicated with hypovolemic shock
  - s/p PES on 2026/05/08
  - PES on 05/14: no active bleeder, previous ulcer s/p hemoclip
. Left femur intertrochanteric fracture, AO 31-A2, status post PFNA on 2026/05/05
[Underlying]
-. Coronary artery disease s/p stenting 10 years ago at other hospital
-. Chronic kidney disease, stage 4
-. Diabetes mellitus
-. Hypertension`,
   out:{headline:"Lt' femur intertrochanteric fracture", phx:'CAD s/p stent, CKD4, DM, HTN', abx:'', warnings:[], items:[
     {t:"Lt' femur intertrochanteric fracture s/p PFNA on 05/05", cc:true},
     {t:'UGIB with hypovolemic shock\n  - s/p PES on 05/08\n  - s/p PES on 05/14, no bleeder', cc:false},
     {t:'Acute respiratory failure s/p ETT + MV on 05/12', cc:false},
     {t:'Pneumonia, Sp/C: KP (05/16)', cc:false}]}},
  {raw:`#. Sepsis, B/C: E.coli
    - Cefazolin (5/20-5/22) -> Flomoxef (5/22- )
#. Sigmoid colon adenocarcinoma with perforation s/p Hartmann procedure on 2026/05/19
#. Ventilator dependence
  - s/p extubation on 5/21, re-intubation on 5/22 (ETT 7.5 fixed 22cm)
＜Past history＞
. Left breast invasive ductal carcinoma s/p modified radical mastectomy on 2015/03/02
. Old cerebral infarction, right MCA territory
. Hypertension`,
   out:{headline:'Sigmoid colon CA with perforation', phx:'HTN, old stroke, breast CA post OP in 2015', abx:'Cefazolin (05/20-05/22) -> Flomoxef (05/22-)', warnings:[], items:[
     {t:'Sigmoid colon CA with perforation s/p Hartmann procedure on 05/19', cc:true},
     {t:'Sepsis, B/C: E. coli', cc:false},
     {t:'Ventilator dependence\n  - s/p extubation on 05/21\n  - s/p re-intubation on 05/22', cc:false}]}}
];
function hxPrompt(p, today){
  const ex = HX_EXAMPLES.map((e, i) => `Example ${i + 1} HIS text:\n${e.raw}\nExample ${i + 1} output:\n${JSON.stringify(e.out)}`).join('\n\n');
  const raw = (p.raw || []).map(x => (x.sec === 'hx' ? '[Underlying] ' : '') + (x.sub ? '  - ' : '. ') + x.t).join('\n');
  return `${ex}\n\nToday is ${today}. Admission date ${p.adm || 'unknown'}. Patient ${sexAge(p)}.\nHIS text:\n${raw}`;
}

// ---------- pump drips: the rate (ml/hr) read off the IVAC at the bedside ----------
// Orders usually say "run as order"; the rate on the pump is typed here. p.rates = {<drug name>: [{v, at, d}, ...]}
const DRIP_RE = /norepinephrine|levophed|vasopressin|dopamine|dobutamine|epinephrine|nicardipine|nitroglycerin|labetalol|esmolol|milrinone|fentanyl|midazolam|propofol|dexmedetomidine|ketamine|morphine|insulin|heparin|somatostatin|octreotide|terlipressin|prazole|amiodarone|furosemide|bumetanide|mannitol/i;
const RATES_KEEP = 20;
function pumpDrips(meds){
  const seen = new Set();
  return icuMeds(meds).active.filter(m => {
    if(!['IRRE','CONT'].includes(m.f) || !DRIP_RE.test(m.n) || m.abx || /lantus|glargine/i.test(m.n)) return false;
    if(/prazole|furosemide|bumetanide/i.test(m.n) && !/\brun\b|\bin\s+(N\.?\/?S|D5W|D5S)|ml\/hr/i.test(drugRecipe(m))) return false;
    const k = medName(m); if(seen.has(k)) return false; seen.add(k); return true;
  });
}
const rateKey = m => medName(m);
const rateNow = (p, key) => { const a = ((p.rates || {})[key] || []); return a[a.length - 1] || null; };   // any day (shown as 上次)
const ratesOn = (p, key, d) => ((p.rates || {})[key] || []).filter(x => x.d === d);
const rateOn = (p, key, d = fieldDay()) => { const a = ratesOn(p, key, d); return a[a.length - 1] || null; };   // this shift only
const dripOff = (p, key, d = fieldDay()) => { const r = rateOn(p, key, d); return !!r && +r.v === 0; };   // turned down to 0 on the pump
function setRate(p, key, d, at, v){
  v = String(v || '').replace(/[^\d.]/g, ''); if(!v) return;
  const a = [...((p.rates || {})[key] || []), {v, at, d}].slice(-RATES_KEEP);
  p.rates = {...p.rates, [key]:a};
}
function removeRate(p, key, i){ const a = ((p.rates || {})[key] || []).filter((x, j) => j !== i); p.rates = {...p.rates, [key]:a}; if(!a.length) delete p.rates[key]; }
// A recipe with the pump rate in it: "4PC in D5W 500ml run as order" + 8 -> "4PC in D5W 500ml run 8ml/hr"
function withRate(recipe, v){
  if(!v) return recipe || '';
  const r = recipe || '';
  if(/run\s+as\s+order|\bas order\b/i.test(r)) return r.replace(/(run\s+)?as order/i, `run ${v}ml/hr`);
  if(/run\s*[\d.]+\s*ml\/hr/i.test(r)) return r.replace(/run\s*[\d.]+\s*ml\/hr/i, `run ${v}ml/hr`);
  return [r, `run ${v}ml/hr`].filter(Boolean).join(' ');
}
// BP from the meds, with the latest pump rates.
function bpWithRates(p, d = fieldDay()){
  const m = icuMeds(p.meds), drips = new Set(pumpDrips(p.meds).map(rateKey));
  const bp = (m.groups.bp || []).filter(x => !/nicardipine|nitroglycerin/.test(pressorOf(x)) || ['IRRE','CONT'].includes(x.f));
  return bp.filter(x => !(drips.has(rateKey(x)) && dripOff(p, rateKey(x), d)))
    .map(x => { const k = rateKey(x), r = drips.has(k) ? rateOn(p, k, d) : null; return [medName(x), withRate(drugRecipe(x), r && r.v)].filter(Boolean).join(' '); }).join(' + ');
}
// What a field shows / copies: BP that still comes from the meds gets the pump rates.
function fieldOut(p, f, d = fieldDay()){
  const v = icuField(p, f, d);
  return f === 'bp' && v.state === 'auto' ? {...v, v:bpWithRates(p, d)} : v;
}
// 重點藥物 with the latest pump rate after each drip.
function keyWithRates(p, d = fieldDay()){
  const m = icuMeds(p.meds), drips = new Set(pumpDrips(p.meds).map(rateKey));
  return MED_GROUPS.filter(g => g[3] === 'key').flatMap(g => m.groups[g[0]] || []).filter(x => !(drips.has(rateKey(x)) && dripOff(p, rateKey(x), d))).map(x => { const r = drips.has(rateKey(x)) ? rateOn(p, rateKey(x), d) : null; return medLabel(x) + (r ? ` [${r.v}ml/hr]` : ''); }).join(', ');
}

// O2 shown on the list only when the demand is high.
const HIGH_O2 = /\b(MV|BiPAP|NIV|HFNC)\b/i;

// ---------- vital signs: read from a photo of the central monitor; T typed by hand ----------
// Each entry: {id, d (shift), at 'HH:MM', hr, rr, spo2, bp, bpKind, bpTime, rhythm, t, src}. Values are text as the monitor
// shows them, a trailing "?" kept (the monitor's own "unreliable" mark).
const VITALS_KEEP = 40;
const MON_SCHEMA = {type:'object', additionalProperties:false, required:['beds'], properties:{beds:{type:'array', items:{type:'object', additionalProperties:false,
  required:['bed','mrn','hr','rr','spo2','bp','bp_kind','bp_time','rhythm'],
  properties:{bed:{type:'string'}, mrn:{type:'string'}, hr:{type:'string'}, rr:{type:'string'}, spo2:{type:'string'}, bp:{type:'string'},
    bp_kind:{type:'string', enum:['NBP','ABP','']}, bp_time:{type:'string'}, rhythm:{type:'string'}}}}}};
const MON_SYSTEM = `You read a photo of an ICU central monitor that shows several beds. For every bed panel you can see, return:
- bed: the 4-digit bed number at the top-left of the panel (e.g. "2559"); mrn: the number under it, digits only ("" if unreadable)
- hr, rr, spo2: the big numbers exactly as shown, keeping a trailing "?" if the monitor shows one ("97?"); "" if not shown
- bp: blood pressure as shown "sys/dia (mean)", e.g. "122/38 (63)"; keep "?" marks; "" if the panel only says 手動 / no numbers
- bp_kind: "ABP" for arterial line, "NBP" for cuff, "" if no BP; bp_time: the time shown next to an NBP (e.g. "13:00"), else ""
- rhythm: the rhythm label on the ECG (e.g. "Sinus Rhythm", "SV Rhythm", "Afib", "Sinus Tach", "SB", "Multiform PVCs"), "" if none
Read carefully; reflections and glare are common. Never guess a digit you cannot see: use "" instead. Skip panels that only say 待機 (standby).`;
const bpParts = s => { const m = String(s || '').match(/(\d{2,3})\s*\/\s*(\d{2,3})/); return m ? {sys:+m[1], dia:+m[2]} : null; };
// Why a value needs a look before it is saved.
function vitalFlags(x){
  const f = {};
  for(const k of ['hr','rr','spo2','bp']) if(/\?/.test(x[k] || '')) f[k] = '監視器標了「?」';
  const b = bpParts(x.bp); if(b && b.sys - b.dia < 15) f.bp = '脈壓過窄，可能是 A-line 波形變鈍';
  return f;
}
// The photo result against the shift's beds: one row per occupied bed (missing ones too).
function monitorPlan(res, d){
  const roster = icuRoster(d) || [], by = {};
  for(const b of (res && res.beds) || []){ const k = icuBed(b.bed); if(k) by[k] = b; }
  return roster.filter(x => x.p).map(({bed, p}) => {
    const b = by[bed];
    if(!b) return {bed, mrn:p.mrn, missing:true};
    const mrnOk = !b.mrn || b.mrn.replace(/\D/g, '') === p.mrn;
    const row = {bed, mrn:p.mrn, hr:b.hr || '', rr:b.rr || '', spo2:b.spo2 || '', bp:b.bp || '', bpKind:b.bp_kind || '', bpTime:b.bp_time || '', rhythm:b.rhythm || '', mrnOk};
    row.flags = vitalFlags(row);
    row.empty = !row.hr && !row.rr && !row.spo2 && !row.bp;
    row.use = mrnOk && !row.empty && !Object.keys(row.flags).length;
    return row;
  });
}
function addVitals(p, d, at, v){
  const e = {id:uid(), d, at, src:v.src || 'photo'};
  for(const k of ['hr','rr','spo2','bp','bpKind','bpTime','rhythm','t']) if(v[k]) e[k] = String(v[k]).trim();
  p.vitals = [...(p.vitals || []), e].slice(-VITALS_KEEP);
  return e;
}
function removeVitals(p, id){ p.vitals = (p.vitals || []).filter(x => x.id !== id); }
const vitalsOf = (p, d) => (p.vitals || []).filter(x => !d || x.d === d);
function vitalsText(e){
  const parts = [];
  if(e.hr) parts.push(`HR ${e.hr}`);
  if(e.rr) parts.push(`RR ${e.rr}`);
  if(e.spo2) parts.push(`SpO2 ${e.spo2}%`.replace('?%', '%?'));
  if(e.bp) parts.push(`${e.bpKind || 'BP'} ${e.bp}${e.bpTime && e.bpTime !== e.at ? ` (${e.bpTime})` : ''}`);
  if(e.t) parts.push(`T ${e.t}°C`);
  if(e.rhythm) parts.push(e.rhythm);
  return parts.join(' · ');
}

// The V/S line: the latest monitor reading of the shift plus the latest T. old = from an earlier shift.
function vsLine(p, d){
  const all = p.vitals || [];
  const pick = list => [...list].reverse().find(e => e.hr || e.rr || e.spo2 || e.bp);
  const pickT = list => [...list].reverse().find(e => e.t);
  let shift = all.filter(e => e.d === d), old = false;
  if(!shift.length && all.length){ const last = all[all.length - 1].d; shift = all.filter(e => e.d === last); old = true; }
  const m = pick(shift), t = pickT(shift);
  if(!m && !t) return null;
  const parts = [];
  if(m){ const {t:_, ...rest} = m; parts.push(vitalsText(rest)); }
  if(t) parts.push(`T ${t.t}°C`);
  const at = m ? m.at : t.at;
  return {text:parts.join(' · '), at, d:(m || t).d, old};
}

// ---------- Lab: p.labs = {date: {key: value}}, p.labHL = {date: {key: 'H'|'L'}} (flags read from the report photo) ----------
// Keys and reference ranges come from the urology app's LAB_KEYS (core.js); other items keep their own name.
const LAB_ORDER = ['Hb','WBC','Plt','Na','K','BUN','Crea','CRP','Lac','INR','BilT','AST','ALT','Alb'];
const LAB_KEEP = 20;
const icuLabLabel = k => (LAB_KEYS.find(x => x[0] === k) || [k, k])[1];
function addLabs(p, date, vals, flags){
  const v = Object.fromEntries(Object.entries(vals || {}).filter(([, x]) => x != null && x !== '' && !isNaN(+x)).map(([k, x]) => [k, +x]));
  if(!Object.keys(v).length) return 0;
  p.labs = {...(p.labs || {}), [date]:{...((p.labs || {})[date] || {}), ...v}};
  if(flags && Object.keys(flags).length) p.labHL = {...(p.labHL || {}), [date]:{...((p.labHL || {})[date] || {}), ...flags}};
  const ds = Object.keys(p.labs).sort(); for(const x of ds.slice(0, -LAB_KEEP)){ delete p.labs[x]; if(p.labHL) delete p.labHL[x]; }
  return Object.keys(v).length;
}
function removeLabs(p, date){ if(p.labs) delete p.labs[date]; if(p.labHL) delete p.labHL[date]; }
function labFlagIcu(p, date, k){
  const hl = ((p.labHL || {})[date] || {})[k]; if(hl) return hl;
  const def = LAB_KEYS.find(x => x[0] === k), v = ((p.labs || {})[date] || {})[k];
  if(!def || v == null) return '';
  return def[2] != null && v < def[2] ? 'L' : def[3] != null && v > def[3] ? 'H' : '';
}
// The latest draw on or before d; every item with the value of the draw before it.
function labTrend(p, d){
  const ds = Object.keys(p.labs || {}).filter(x => x <= d).sort(), ld = ds.pop(); if(!ld) return null;
  const cur = p.labs[ld], keys = [...LAB_ORDER.filter(k => k in cur), ...Object.keys(cur).filter(k => !LAB_ORDER.includes(k))];
  return {d:ld, items:keys.map(k => { const pd = [...ds].reverse().find(x => p.labs[x][k] != null);
    return {k, l:icuLabLabel(k), v:cur[k], prev:pd ? p.labs[pd][k] : null, pd:pd || null, f:labFlagIcu(p, ld, k)}; })};
}
function labText(p, d){
  const t = labTrend(p, d); if(!t) return '';
  return t.items.map(x => `${x.l} ${x.prev != null && x.prev !== x.v ? x.prev + '→' : ''}${x.v}`).join(', ') + (t.d !== d ? ` (${md(t.d)})` : '');
}
// The photo reader: same screen and keys as the urology app.
const ICU_LAB_SCHEMA = {type:'object', additionalProperties:false, required:['mrn','results'], properties:{
  mrn:{type:'string'}, results:{type:'array', items:{type:'object', additionalProperties:false, required:['date','values'], properties:{
    date:{type:'string'}, values:{type:'array', items:{type:'object', additionalProperties:false, required:['key','value','flag'],
      properties:{key:{type:'string'}, value:{type:'number'}, flag:{type:'string', enum:['H','L','']}}}}}}}}};
const ICU_LAB_SYSTEM = `你負責從台灣長庚醫院 HIS「檢驗報告」畫面的照片中擷取檢驗數值（ICU 病人）。
指定項目對應的 key：WBC, Hb (Hemoglobin), Plt (Platelets), CRP, BUN, Crea (血液 Creatinine，不是尿液), Na, K, AST (GOT), ALT (GPT), ALKP, GGT, BilT (Total Bilirubin), BilD (Direct Bilirubin), Alb (Albumin), INR (不是 P.T 秒數), Lac (Lactate)。
畫面上其他有數值的項目（例如 pH、PaCO2、PaO2、HCO3、PCT、Troponin、Mg、Ca、P、Ammonia、Glucose、Lipase、ANC）也要列出，key 用畫面上的項目名稱（簡短，去掉單位與檢體）。
每一欄是一次抽血（欄位標題如 20261230 0456）。每個有數值的日期各輸出一筆，date 用 YYYY-MM-DD；同一天多個時間欄位時逐項合併，取時間較晚的值。
value 只填數字（去掉 H/L）；畫面標 H 的 flag 填 "H"、標 L 的填 "L"，沒有標記填 ""。沒有出現的項目不要列。
mrn：畫面上看得到的病歷號（只要數字），看不到填空字串。只填畫面上確實看得到的數字，不要推測。`;
// {mrn, results} -> saved draws; returns {n, dates, mrnBad}
function labsFromPhoto(p, res){
  const mrnBad = !!(res.mrn && String(res.mrn).replace(/\D/g, '') && String(res.mrn).replace(/\D/g, '') !== p.mrn);
  if(mrnBad) return {n:0, dates:[], mrnBad};
  let n = 0; const dates = [];
  for(const r of res.results || []){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(r.date || '')) continue;
    const vals = {}, fl = {};
    for(const x of r.values || []){ const k = labKey(x.key); if(!k) continue; vals[k] = x.value; if(x.flag) fl[k] = x.flag; }
    const c = addLabs(p, r.date, vals, fl); if(c){ n += c; dates.push(r.date); }
  }
  return {n, dates, mrnBad};
}
// One typed or dictated line ("Hb 12.4 WBC 11.2 BUN/Cr 22/0.9") for draw date d; names the app didn't know are returned.
function labsFromLine(p, d, text){
  const got = parseLabSpeech(text, (I.settings || {}).labAlias), vals = {}, unknown = [];
  for(const x of got){ if(x.k) vals[x.k] = x.v; else if(x.raw) unknown.push(`${x.raw} ${x.v}`); }
  return {n:addLabs(p, d, vals), unknown};
}

// ---------- cultures: p.cultures = [{id, site, d (sent), org ('' = pending), note}] ----------
const CULTURE_KEEP = 30, CULTURE_DAYS = 30;
const NO_GROWTH = /no growth|negative|normal flora|contaminat/i;
function addCulture(p, c){ p.cultures = [...(p.cultures || []), {id:uid(), site:c.site, d:c.d, org:c.org || '', note:c.note || ''}].slice(-CULTURE_KEEP); }
function setCulture(p, id, patch){ p.cultures = (p.cultures || []).map(x => x.id === id ? {...x, ...patch} : x); }
function removeCulture(p, id){ p.cultures = (p.cultures || []).filter(x => x.id !== id); }
const cultureText = c => `${c.site}(${md(c.d)}): ${c.org || 'pending'}${c.note ? ' ' + c.note : ''}`;
// Newest first; results older than a month drop off (pending ones stay).
function culturesOf(p, d = fieldDay()){
  const from = addDays(d, -CULTURE_DAYS);
  return (p.cultures || []).filter(c => !c.org || c.d >= from).sort((a, b) => b.d.localeCompare(a.d));
}
const culturesLine = (p, d) => culturesOf(p, d).map(cultureText).join('; ');
const hasBug = (p, d) => culturesOf(p, d).some(c => c.org && !NO_GROWTH.test(c.org));

// ---------- the handoff window: one card per bed, in the order the user speaks ----------
const vnum = s => parseFloat(String(s || '').replace(/[^\d.]/g, ''));
// This shift's latest monitor reading and T; stable = nothing out of range and no "?".
function vsStatus(p, d){
  const sh = (p.vitals || []).filter(e => e.d === d); if(!sh.length) return null;
  const m = [...sh].reverse().find(e => e.hr || e.rr || e.spo2 || e.bp), t = [...sh].reverse().find(e => e.t), bad = [];
  if(m){
    if(/\?/.test([m.hr, m.rr, m.spo2, m.bp].join(''))) bad.push('?');
    const hr = vnum(m.hr), rr = vnum(m.rr), sp = vnum(m.spo2), sb = vnum(String(m.bp || '').split('/')[0]);
    if(hr && (hr < 50 || hr > 120)) bad.push('HR');
    if(rr && (rr < 8 || rr > 30)) bad.push('RR');
    if(sp && sp < 92) bad.push('SpO2');
    if(sb && (sb < 90 || sb > 180)) bad.push('BP');
  }
  if(t){ const tv = vnum(t.t); if(tv >= 38 || tv < 35.5) bad.push('T'); }
  const vs = vsLine(p, d);
  return {stable:!bad.length, bad, text:vs.text, at:vs.at};
}
// A culture result or a named organism anywhere in the Abx line or the history: not empirical.
const ICU_CULTURE_RE = /\b[A-Za-z]{1,4}\/C\b|culture|\bcul\b|bacteremia|\bMDR|MRSA|VRE|\bCR[A-Z]{1,4}\b|E\.?\s?coli|klebsiella|\bKP\b|pseudomonas|\bPsA\b|acinetobacter|\bAB\b|enterococ|enterobacter|staphylococ|streptococ|candida|serratia|proteus/i;
// [label, text, cls] rows; empty rows stay so the card shows what is still missing.
function handoffRows(p, d){
  const R = [], cc = p.items.filter(x => x.cc), pr = p.items.filter(x => !x.cc), hist = [...cc, ...pr].map(x => x.t).join('\n');
  const fo = f => fieldOut(p, f, d).v;
  if(hist) R.push(['病史', hist, '']);
  if(p.hx) R.push(['Phx', p.hx, 'sub']);
  const vs = vsStatus(p, d);
  R.push(['V/S', vs ? (vs.stable ? `Stable（${vs.text}，${vs.at}）` : `${vs.text}（${vs.at}）`) : '', vs && !vs.stable ? 'bad' : '']);
  R.push(['意識', [fo('gcs'), fo('o2')].filter(Boolean).join('　'), '']);
  if(fo('bp')) R.push(['升壓劑', fo('bp'), '']);
  R.push(['Feeding', fo('feeding'), '']);
  if(fo('ivf')) R.push(['IVF', fo('ivf'), '']);
  const abx = fo('abx');
  if(abx) R.push(['Abx', abx + (hasBug(p, d) || ICU_CULTURE_RE.test(abx + '\n' + hist) ? '' : '（empirical）'), 'abx']);
  const cu = culturesLine(p, d); if(cu) R.push(['Culture', cu, /pending/.test(cu) ? 'pend' : '']);
  R.push(['Lab', labText(p, d), '']);
  const ho = ((p.handoff || {})[d] || '').trim(); if(ho) R.push(['交班', ho, 'ho']);
  if(fo('other')) R.push(['其他', fo('other'), '']);
  return R;
}
const handoffHead = p => `[${p.bed}] ${sexAge(p)} ${p.name}${p.headline ? '  ' + p.headline : ''}${p.dnr ? '  ' + p.dnr : ''}`;
function handoffText(d){
  const r = (icuRoster(d) || []).filter(x => x.p), type = icuTypeName((I.shifts[d] || {}).type);
  return `<${md(d)} ${type} 交班>\n\n` + r.map(x => [handoffHead(x.p), ...handoffRows(x.p, d).filter(y => y[1]).map(([k, v]) => `${k}: ${v.replace(/\n/g, '\n    ')}`)].join('\n')).join('\n\n') + '\n';
}

// ---------- iCloud sync (same scheme as the 查房 app: per item, last change wins) ----------
// Items: p:<mrn> patients, h:<date> shift snapshots, a:abbr drug names, o:opts remembered choices. Settings stay on each device.
let ISNAP = null;
function icuSyncItems(s){
  const m = {};
  for(const [k, p] of Object.entries(s.patients || {})) m['p:' + k] = p;
  for(const [k, x] of Object.entries(s.shifts || {})) m['h:' + k] = x;
  m['a:abbr'] = s.abbr || {};
  m['o:opts'] = s.opts || {};
  return m;
}
const ICU_FIXED_ITEMS = ['a:abbr','o:opts'];
function icuSyncMeta(s){ s.sync = s.sync || {}; s.sync.mt = s.sync.mt || {}; s.sync.tomb = s.sync.tomb || {}; return s.sync; }
function icuStamp(s, now){
  const meta = icuSyncMeta(s), cur = {};
  for(const [k, v] of Object.entries(icuSyncItems(s))){
    cur[k] = JSON.stringify(v);
    if(ISNAP && ISNAP[k] !== cur[k]){ meta.mt[k] = now; delete meta.tomb[k]; }
  }
  if(ISNAP) for(const k of Object.keys(ISNAP)) if(!(k in cur) && !ICU_FIXED_ITEMS.includes(k)){ meta.tomb[k] = now; delete meta.mt[k]; }
  ISNAP = cur;
}
function icuResetSnap(s){ ISNAP = null; icuStamp(s, 0); }
function icuGetItem(s, k){
  const id = k.slice(2);
  if(k[0] === 'p') return (s.patients || {})[id];
  if(k[0] === 'h') return (s.shifts || {})[id];
  if(k === 'a:abbr') return s.abbr;
  if(k === 'o:opts') return s.opts;
}
function icuSetItem(s, k, v){
  const id = k.slice(2);
  if(k === 'a:abbr'){ s.abbr = v || {}; return; }
  if(k === 'o:opts'){ s.opts = v || {}; return; }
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
function icuSyncFile(s, device, now){
  const o = JSON.parse(JSON.stringify(s));
  delete o.settings;
  o.app = 'icu';
  o.syncFrom = {device, at:now};
  return o;
}
