/* =====================================================================
   SEVESO — categorie "Opslag gevaargoed"  (v2.1)
   - GEEN productgegevens in de app: de inventaris komt uit een PDF die je
     zelf importeert (of manueel invoert) en met "Opslaan" offline bewaard
     wordt (IndexedDB, sleutel 'seveso2').
   - Rondgang: per stof aanvinken "aangetroffen" + aantal kg corrigeren.
   - Seveso-berekening: sommatieregel per rubriek H, P, E, getoond als
     waarden (niet %) met de volledig uitgeschreven formule. Waarde < 1 =
     onder de drempel, >= 1 = drempel bereikt.
   - Totaal per VLAREM-rubriek (17.x).
   - Export naar PDF (A4 liggend) en Excel (met formules).
   Bron sommatieregel: FOD WASO, "Werkwijze voor het bepalen van de
   Sevesostatus van een onderneming".
   ===================================================================== */
const SEVESO = (() => {

  const STORE_KEY = 'seveso2';

  /* ---------------- Categorieën + drempels (ton) — Seveso III, bijlage 1 deel 1 ---------------- */
  const CATS = [
    { code: 'H1', r: 'H', ql: 5, qh: 20, label: 'Acute toxiciteit cat. 1 (alle blootstellingswegen)' },
    { code: 'H2', r: 'H', ql: 50, qh: 200, label: 'Acute toxiciteit cat. 2 (alle wegen) en cat. 3 (inhalatie)' },
    { code: 'H3', r: 'H', ql: 50, qh: 200, label: 'STOT SE cat. 1 (specifieke doelorgaantoxiciteit, eenmalig)' },
    { code: 'P1a', r: 'P', ql: 10, qh: 50, label: 'Ontplofbare stoffen: instabiel of afd. 1.1, 1.2, 1.3, 1.5, 1.6' },
    { code: 'P1b', r: 'P', ql: 50, qh: 200, label: 'Ontplofbare stoffen: afdeling 1.4' },
    { code: 'P2', r: 'P', ql: 10, qh: 50, label: 'Ontvlambare gassen cat. 1 of 2' },
    { code: 'P3a', r: 'P', ql: 150, qh: 500, label: 'Ontvlambare aerosolen (met ontvlambare gassen/vloeistoffen cat. 1)' },
    { code: 'P3b', r: 'P', ql: 5000, qh: 50000, label: 'Ontvlambare aerosolen (zonder die gassen/vloeistoffen)' },
    { code: 'P4', r: 'P', ql: 50, qh: 200, label: 'Oxiderende gassen cat. 1' },
    { code: 'P5a', r: 'P', ql: 10, qh: 50, label: 'Ontvlambare vloeistoffen cat. 1, of cat. 2/3 boven kookpunt bewaard' },
    { code: 'P5b', r: 'P', ql: 50, qh: 200, label: 'Ontvlambare vloeistoffen cat. 2/3 met bijzondere procesomstandigheden' },
    { code: 'P5c', r: 'P', ql: 5000, qh: 50000, label: 'Ontvlambare vloeistoffen cat. 2/3 (overige)' },
    { code: 'P6a', r: 'P', ql: 10, qh: 50, label: 'Zelfontledende stoffen / organische peroxiden type A of B' },
    { code: 'P6b', r: 'P', ql: 50, qh: 200, label: 'Zelfontledende stoffen / organische peroxiden type C t/m F' },
    { code: 'P7', r: 'P', ql: 50, qh: 200, label: 'Pyrofore vloeistoffen en vaste stoffen cat. 1' },
    { code: 'P8', r: 'P', ql: 50, qh: 200, label: 'Oxiderende vloeistoffen en vaste stoffen cat. 1, 2, 3' },
    { code: 'E1', r: 'E', ql: 100, qh: 200, label: 'Aquatisch milieu: acuut cat. 1 of chronisch cat. 1 (H400/H410)' },
    { code: 'E2', r: 'E', ql: 200, qh: 500, label: 'Aquatisch milieu: chronisch cat. 2 (H411)' },
    { code: 'O1', r: 'O', ql: 100, qh: 500, label: 'Stoffen met EUH014 (reageert heftig met water)' },
    { code: 'O2', r: 'O', ql: 100, qh: 500, label: 'Stoffen die met water ontvlambaar gas vormen, cat. 1 (H260)' },
    { code: 'O3', r: 'O', ql: 50, qh: 200, label: 'Stoffen met EUH029 (vormt giftig gas met water)' }
  ];
  const CAT = Object.fromEntries(CATS.map(c => [c.code, c]));
  const RUBRICS = [
    { r: 'H', title: 'H — Gezondheidsgevaren' },
    { r: 'P', title: 'P — Fysische gevaren' },
    { r: 'E', title: 'E — Milieugevaren' },
    { r: 'O', title: 'O — Overige (enkel individueel getoetst)' }
  ];
  const RUB_NAME = { H: 'Gezondheidsgevaren', P: 'Fysische gevaren', E: 'Milieugevaren', O: 'Overige' };
  const GHS = [
    ['GHS01', 'Explosief'], ['GHS02', 'Ontvlambaar'], ['GHS03', 'Oxiderend'],
    ['GHS04', 'Gas onder druk'], ['GHS05', 'Bijtend'], ['GHS06', 'Giftig'],
    ['GHS07', 'Schadelijk/irriterend'], ['GHS08', 'Gezondheidsgevaar'], ['GHS09', 'Milieugevaarlijk']
  ];
  const MODES = { alle: 'Volledige inventaris', gevonden: 'Enkel gecontroleerde stoffen' };
  const DEFAULT_LIMITS = { 'E1+E2': 499000, P5a: 20000, P5c: 600000, H1: 5000, H2: 40000, H3: 40000,   // 'Seveso Max' (kg) uit je printscreen
    '17.3.2.2': 620000, '17.3.2.3': 600000, '17.3.3.2': 25000, '17.3.6': 700000, '17.3.7': 740000, '17.3.8': 499000, '17.3.4': 700000, '17.3.5': 45000 };   // 'Vergund' per VLAREM-rubriek (kg)
  const GROUPS = { 'E1+E2': ['E1', 'E2'], H: ['H1', 'H2', 'H3'], P: ['P1a', 'P1b', 'P2', 'P3a', 'P3b', 'P4', 'P5a', 'P5b', 'P5c', 'P6a', 'P6b', 'P7', 'P8'] };

  /* ---------------- toestand ---------------- */
  let data = null;      // { items:[...], meta:{...} }
  let ui = { open: null, filter: '', show: 'alle', imp: null, alerted: new Set() };
  let ghsCustom = {};  // eigen geüploade pictogrammen (overschrijven de standaard), offline bewaard
  let ghsIcons = {};   // actief: standaard (GHS_DEFAULT) + eigen
  const applyGhs = () => { ghsIcons = Object.assign({}, (typeof GHS_DEFAULT !== 'undefined' ? GHS_DEFAULT : {}), ghsCustom); };
  let saveTimer = null;

  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const num = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? n : 0; };
  const nf = (v, d = 0) => (Number(v) || 0).toLocaleString('nl-BE', { minimumFractionDigits: d, maximumFractionDigits: d });
  const nid = () => 'sv_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const cmp = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'nl', { sensitivity: 'base', numeric: true });
  const today = () => new Date().toISOString().slice(0, 10);

  function emptyItem() {
    return { id: nid(), name: '', kg: 0, check: '', found: false, extern: false, kgFound: null, vlarem: '', allH: '', ghs: [],
      cat: { H: [], P: [], E: [], O: [] }, sds: '', un: '', adr: '', vg: '', liters: null, opm: '',
      customRubric: '', customQL: null, customQH: null };
  }
  function normalize(it) {
    const o = Object.assign(emptyItem(), it);
    o.id = it.id || nid();
    o.cat = Object.assign({ H: [], P: [], E: [], O: [] }, it.cat || {});
    o.ghs = Array.isArray(it.ghs) ? it.ghs : [];
    o.kgFound = (it.kgFound === '' || it.kgFound === undefined) ? null : it.kgFound;
    if (it.found && !it.check) o.check = 'OK';          // oudere data: aangevinkt = OK
    o.found = !!o.check;
    return o;
  }
  function emptyData() { return { items: [], meta: { source: '', importedAt: '', mode: 'alle', datum: today(), door: '', opm: '', limits: Object.assign({}, DEFAULT_LIMITS), limitsSeeded: true } }; }

  async function load() {
    if (data) return data;
    const saved = await QHSE_DB.getSetting(STORE_KEY, null);
    if (saved && Array.isArray(saved.items)) {
      data = { items: saved.items.map(normalize), meta: Object.assign(emptyData().meta, saved.meta || {}) };
      migrateLimits();
    } else {
      data = emptyData();
      try { const g = await QHSE_DB.getSetting('seveso2_limits', null); if (g) { data.meta.limits = g; } } catch (e) {}
    }
    try { ghsCustom = (await QHSE_DB.getSetting('seveso2_ghs', {})) || {}; } catch (e) { ghsCustom = {}; }
    applyGhs();
    try { const li = await QHSE_DB.getSetting('seveso2_import', null); if (li && li.mapping) ui.imp = li; } catch (e) {}
    // Opruimen: de eerste testversie (2.0) bewaarde de productlijst onder 'seveso' — die hoort niet meer in de app.
    try { const legacy = await QHSE_DB.getSetting('seveso', null); if (legacy) await QHSE_DB.setSetting('seveso', null); } catch (e) {}
    return data;
  }
  function migrateLimits() {
    const m = data.meta;
    if (!m.limits || typeof m.limits !== 'object') m.limits = {};
    if (m.permit && typeof m.permit === 'object') {                    // v2.1-testversie: vergund in ton -> kg
      Object.entries(m.permit).forEach(([k, v]) => { if (v > 0 && !(k in m.limits)) m.limits[k] = Number(v) * 1000; });
      delete m.permit;
    }
    if (!m.limitsSeeded) { Object.entries(DEFAULT_LIMITS).forEach(([k, v]) => { if (!(k in m.limits)) m.limits[k] = v; }); m.limitsSeeded = true; }
  }
  async function persist() { clearTimeout(saveTimer); await QHSE_DB.setSetting(STORE_KEY, data); }
  function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { QHSE_DB.setSetting(STORE_KEY, data).catch(() => {}); }, 350); }
  const sorted = () => data.items.slice().sort(cmp);
  const byId = (id) => data.items.find(i => i.id === id);

  /* ---------------- hoeveelheden ---------------- */
  const effKg = (it) => (it.kgFound !== null && it.kgFound !== undefined && it.kgFound !== '') ? num(it.kgFound) : num(it.kg);
  const counted = (it, mode) => mode === 'gevonden' ? !!it.check : true;
  const usedKg = (it, mode) => counted(it, mode) ? effKg(it) : 0;

  /* ---------------- H-zinnen -> categorieën / GHS ---------------- */
  function hCodes(text) {
    return (String(text || '').toUpperCase().match(/EUH\s?\d{3}|H[\s,.]?\d{3}[A-Z]{0,2}/g) || []).map(x => x.replace(/[\s,.]/g, ''));
  }
  const hBase = (c) => c.startsWith('EUH') ? c : c.replace(/[A-Z]+$/, '');
  function suggest(text) {
    const codes = hCodes(text).map(hBase);
    const has = (...c) => c.some(x => codes.includes(x));
    const out = { H: [], P: [], E: [], O: [], notes: [] };
    if (has('H400', 'H410')) out.E.push('E1'); else if (has('H411')) out.E.push('E2');
    if (has('H370')) out.H.push('H3');
    if (has('H331')) out.H.push('H2');
    if (has('H300', 'H310', 'H330')) out.notes.push('H300/H310/H330: kies H1 (cat. 1) of H2 (cat. 2) volgens het SDS');
    if (has('H200', 'H201', 'H202', 'H203', 'H205')) out.P.push('P1a');
    if (has('H204')) out.P.push('P1b');
    if (has('H220', 'H221')) out.P.push('P2');
    if (has('H222', 'H223')) out.notes.push('H222/H223 (aerosol): kies P3a of P3b');
    if (has('H270')) out.P.push('P4');
    if (has('H224')) out.P.push('P5a');
    else if (has('H225', 'H226')) { out.P.push('P5c'); out.notes.push('H225/H226: standaard P5c; P5a/P5b indien boven kookpunt of onder bijzondere procesomstandigheden (hoge druk/temperatuur)'); }
    if (has('H240', 'H241')) out.P.push('P6a');
    if (has('H242')) out.P.push('P6b');
    if (has('H250')) out.P.push('P7');
    if (has('H271', 'H272')) out.P.push('P8');
    if (has('EUH014')) out.O.push('O1');
    if (has('H260')) out.O.push('O2');
    if (has('EUH029')) out.O.push('O3');
    return out;
  }
  const H2GHS = { H200: 1, H201: 1, H202: 1, H203: 1, H204: 1, H205: 1, H240: 1, H241: 1, H242: 1,
    H220: 2, H221: 2, H222: 2, H223: 2, H224: 2, H225: 2, H226: 2, H228: 2, H250: 2, H251: 2, H252: 2, H260: 2, H261: 2,
    H270: 3, H271: 3, H272: 3, H280: 4, H281: 4, H290: 5, H314: 5, H318: 5,
    H300: 6, H301: 6, H310: 6, H311: 6, H330: 6, H331: 6,
    H302: 7, H312: 7, H332: 7, H315: 7, H317: 7, H319: 7, H335: 7, H336: 7,
    H304: 8, H334: 8, H340: 8, H341: 8, H350: 8, H351: 8, H360: 8, H361: 8, H370: 8, H371: 8, H372: 8, H373: 8,
    H400: 9, H410: 9, H411: 9 };
  function ghsFromH(text) {
    const s = new Set();
    hCodes(text).map(hBase).forEach(c => { if (H2GHS[c]) s.add('GHS0' + H2GHS[c]); });
    return [...s].sort();
  }
  function applySuggest(it) {
    const sg = suggest(it.allH);
    ['H', 'P', 'E', 'O'].forEach(r => sg[r].forEach(c => { if (!it.cat[r].includes(c)) it.cat[r].push(c); }));
    ghsFromH(it.allH).forEach(g => { if (!it.ghs.includes(g)) it.ghs.push(g); });
    it.ghs.sort();
  }

  function warnings(it) {
    const w = [];
    const hasE = it.cat.E.length > 0;
    const g09 = it.ghs.includes('GHS09');
    if (hasE && !g09) w.push('Controleer SDS: E-categorie gekozen, maar GHS09 niet aangeduid.');
    if (g09 && !hasE && (it.name || it.kg)) w.push('Controleer SDS: GHS09 aangeduid, maar geen E1/E2 gekozen (H412 telt niet mee).');
    const sg = suggest(it.allH);
    ['H', 'P', 'E', 'O'].forEach(r => sg[r].forEach(c => { if (!it.cat[r].includes(c)) w.push('H-zinnen wijzen op ' + c + ' — niet aangevinkt.'); }));
    sg.notes.forEach(n => w.push(n));
    const anyCat = ['H', 'P', 'E', 'O'].some(r => it.cat[r].length);
    if (effKg(it) > 0 && !anyCat && !it.customRubric) w.push('Geen Seveso-categorie gekozen: deze stof telt niet mee in de berekening.');
    return w;
  }

  /* ---------------- berekening ---------------- */
  function lowest(codes) {
    let best = null;
    codes.forEach(c => { const k = CAT[c]; if (k && (!best || k.ql < best.ql || (k.ql === best.ql && k.qh < best.qh))) best = k; });
    return best;
  }
  const vlaremTokens = (s) => [...new Set(String(s || '').match(/\d{1,2}(?:\.\d+)+/g) || [])];

  function calc(items, mode) {
    const catTon = {}; CATS.forEach(c => catTon[c.code] = 0);
    const groups = { H: new Map(), P: new Map(), E: new Map() };
    const rows = new Map();
    const vl = new Map();
    let totalKg = 0, invKg = 0, foundCount = 0, okCount = 0, nokCount = 0;
    const grpKg = { 'E1+E2': 0, H: 0, P: 0 };
    items.forEach(it => {
      invKg += num(it.kg); if (it.check) foundCount++; if (it.check === 'OK') okCount++; if (it.check === 'NOK') nokCount++;
      const kg = usedKg(it, mode); totalKg += kg;
      const ton = kg / 1000;
      const rr = { kg, ton, H: null, P: null, E: null };
      ['H', 'P', 'E', 'O'].forEach(r => it.cat[r].forEach(c => { if (CAT[c]) catTon[c] += ton; }));
      Object.entries(GROUPS).forEach(([g, codes]) => { if (codes.some(c => (it.cat[CAT[c].r] || []).includes(c))) grpKg[g] += kg; });
      ['H', 'P', 'E'].forEach(r => {
        let key = null, label = '', ql = 0, qh = 0, code = null;
        if (it.customRubric === r && num(it.customQL) > 0 && num(it.customQH) > 0) {
          key = 'eigen:' + (it.name || it.id); label = (it.name || 'benoemde stof') + ' (eigen drempel)'; ql = num(it.customQL); qh = num(it.customQH); code = 'eigen';
        } else {
          const k = lowest(it.cat[r]); if (k) { key = k.code; label = k.code; ql = k.ql; qh = k.qh; code = k.code; }
        }
        if (key) {
          const g = groups[r].get(key) || { key, code, label, ql, qh, ton: 0, n: 0 };
          g.ton += ton; g.n++; groups[r].set(key, g);
          rr[r] = { code, ql, qh, l: ton / ql, h: ton / qh };
        }
      });
      rows.set(it.id, rr);
      vlaremTokens(it.vlarem).forEach(t => { const v = vl.get(t) || { kg: 0, n: 0 }; v.kg += kg; if (kg > 0) v.n++; vl.set(t, v); });
    });
    const sum = { H: { l: 0, h: 0 }, P: { l: 0, h: 0 }, E: { l: 0, h: 0 } };
    ['H', 'P', 'E'].forEach(r => groups[r].forEach(g => { sum[r].l += g.ton / g.ql; sum[r].h += g.ton / g.qh; }));
    const cats = CATS.map(c => ({ code: c.code, r: c.r, label: c.label, ql: c.ql, qh: c.qh, ton: catTon[c.code], vl: catTon[c.code] / c.ql, vh: catTon[c.code] / c.qh }));
    let overall = 'niet';
    if (cats.some(c => c.vh >= 1) || ['H', 'P', 'E'].some(r => sum[r].h >= 1)) overall = 'hoog';
    else if (cats.some(c => c.vl >= 1) || ['H', 'P', 'E'].some(r => sum[r].l >= 1)) overall = 'laag';
    else if (cats.some(c => c.vl >= 0.9) || ['H', 'P', 'E'].some(r => sum[r].l >= 0.9)) overall = 'opgelet';
    const vlarem = [...vl.entries()].map(([code, v]) => ({ code, kg: v.kg, n: v.n }))
      .sort((a, b) => a.code.localeCompare(b.code, 'nl', { numeric: true }));
    return { cats, groups, sum, rows, totalKg, invKg, foundCount, okCount, nokCount, overall, vlarem, grpTon: { 'E1+E2': grpKg['E1+E2'] / 1000, H: grpKg.H / 1000, P: grpKg.P / 1000 } };
  }
  const OVERALL_TXT = {
    hoog: 'HOGEDREMPELINRICHTING — een hoge drempel is bereikt of overschreden (waarde ≥ 1)',
    laag: 'LAGEDREMPELINRICHTING — een lage drempel is bereikt of overschreden (waarde ≥ 1)',
    opgelet: 'OPGELET — waarde ≥ 0,9: de lage drempel wordt benaderd',
    niet: 'Niet onderworpen — alle waarden < 1'
  };
  const OVERALL_CLS = { hoog: 'sv-red', laag: 'sv-amber', opgelet: 'sv-yellow', niet: 'sv-green' };
  const vcls = (v) => v >= 1 ? 'sv-p-hoog' : (v >= 0.9 ? 'sv-p-opgelet' : 'sv-p-ok');
  const f3 = (v) => nf(v, 3);
  const cmpTxt = (v) => v >= 1 ? '≥ 1' : '< 1';

  /* Uitgeschreven formule voor één rubriek en drempeltype */
  function formulaParts(res, r, kind) {
    const Q = kind === 'l' ? 'ql' : 'qh';
    const gs = [...res.groups[r].values()].filter(g => g.ton > 0).sort((a, b) => a[Q] - b[Q] || String(a.label).localeCompare(String(b.label)));
    const total = res.sum[r][kind];
    return {
      name: 'Som q/' + (kind === 'l' ? 'QL' : 'QH'),
      empty: !gs.length,
      terms: gs.map(g => nf(g.ton, 3) + ' t / ' + nf(g[Q]) + ' (' + g.label + ')').join(' + '),
      values: gs.map(g => f3(g.ton / g[Q])).join(' + '),
      total
    };
  }

  /* ---------------- limieten (kg): Seveso Max per categorie, vergund per VLAREM-rubriek, per groep ---------------- */
  const CAT_SHORT = { H1: 'Acuut giftig cat. 1', H2: 'Acuut giftig cat. 2/3', H3: 'STOT SE 1 · H370', P1a: 'Ontplofbaar', P1b: 'Ontplofbaar 1.4', P2: 'Ontvlambare gassen',
    P3a: 'Aerosolen (a)', P3b: 'Aerosolen (b)', P4: 'Oxiderende gassen', P5a: 'Ontvl. vloeistof (a)', P5b: 'Ontvl. vloeistof (b)', P5c: 'Ontvl. vloeistof · H225/H226',
    P6a: 'Zelfontledend A/B', P6b: 'Zelfontledend C-F', P7: 'Pyrofoor', P8: 'Oxiderend', E1: 'H400 / H410', E2: 'H411', O1: 'EUH014', O2: 'H260', O3: 'EUH029' };
  const GROUP_NAME = { 'E1+E2': 'E1 + E2 (milieugevaarlijk)', H: 'Alle H (H1–H3)', P: 'Alle P (P1–P8)' };
  const keyType = (k) => GROUPS[k] ? 'grp' : (/^\d/.test(k) ? 'vl' : 'cat');
  const limitKg = (key) => { const v = data.meta.limits && data.meta.limits[key]; return v > 0 ? Number(v) : 0; };
  const limitLabel = (k) => ({ cat: 'Seveso Max', vl: 'Vergund', grp: 'Vergund' }[keyType(k)]);
  const keyName = (k) => keyType(k) === 'grp' ? GROUP_NAME[k] : (keyType(k) === 'vl' ? 'VLAREM ' + k : k + ' · ' + (CAT_SHORT[k] || ''));
  const tonTxt = (t) => nf(t, t >= 100 ? 1 : (t >= 1 ? 2 : 3)) + ' ton';

  function currentTon(res, key) {
    const t = keyType(key);
    if (t === 'grp') return res.grpTon[key] || 0;
    if (t === 'vl') { const v = res.vlarem.find(x => x.code === key); return v ? v.kg / 1000 : 0; }
    const c = res.cats.find(x => x.code === key); return c ? c.ton : 0;
  }
  function limitItems(res) {
    return Object.keys(data.meta.limits || {}).filter(k => limitKg(k) > 0).map(k => {
      const ton = currentTon(res, k), lim = limitKg(k) / 1000;
      return { key: k, type: keyType(k), ton, limitTon: lim, ratio: ton / lim, margin: lim - ton };
    });
  }
  function contributors(key, mode) {
    const t = keyType(key);
    return data.items.map(it => {
      let hit = false;
      if (t === 'vl') hit = vlaremTokens(it.vlarem).includes(key);
      else if (t === 'grp') hit = GROUPS[key].some(c => it.cat[CAT[c].r].includes(c));
      else hit = it.cat[CAT[key].r].includes(key);
      return hit ? { it, kg: usedKg(it, mode) } : null;
    }).filter(x => x && x.kg > 0).sort((a, b) => b.kg - a.kg);
  }

  /* tegels: groepen, Seveso-categorieën en VLAREM-rubrieken met hoeveelheid of limiet */
  function dashTiles(res) {
    const tiles = [];
    Object.keys(GROUPS).filter(g => limitKg(g) > 0).forEach(g => tiles.push({ key: g, kind: 'grp', title: GROUP_NAME[g], ton: res.grpTon[g], kg: res.grpTon[g] * 1000, ql: 0, qh: 0, limit: limitKg(g) / 1000 }));
    res.cats.filter(c => c.ton > 0 || limitKg(c.code) > 0).forEach(c => {
      tiles.push({ key: c.code, kind: 'cat', title: c.code + ' · ' + (CAT_SHORT[c.code] || ''), ton: c.ton, kg: c.ton * 1000, ql: c.ql, qh: c.qh, limit: limitKg(c.code) / 1000 });
    });
    res.vlarem.filter(v => v.kg > 0 || limitKg(v.code) > 0).forEach(v => {
      tiles.push({ key: v.code, kind: 'vl', title: v.code + ' · VLAREM-rubriek', ton: v.kg / 1000, kg: v.kg, ql: 0, qh: 0, limit: limitKg(v.code) / 1000 });
    });
    Object.keys(data.meta.limits || {}).filter(k => limitKg(k) > 0 && keyType(k) === 'vl' && !res.vlarem.find(v => v.code === k)).forEach(k => {
      if (!tiles.find(t => t.key === k)) tiles.push({ key: k, kind: 'vl', title: k + ' · VLAREM-rubriek', ton: 0, kg: 0, ql: 0, qh: 0, limit: limitKg(k) / 1000 });
    });
    return tiles;
  }
  function tileState(t) {
    if (t.limit > 0) { const r = t.ton / t.limit; if (r >= 1) return 'red'; if (r >= 0.9) return 'amber'; }
    if (t.kind === 'cat') { if (t.ton >= t.qh) return 'red'; if (t.ton >= t.ql) return 'amber'; if (t.ton >= 0.9 * t.ql) return 'yellow'; }
    return 'green';
  }
  function barHtml(t) {
    const scale = Math.max(t.ton, t.qh || 0, t.limit || 0) * 1.06;
    if (!scale || (t.kind !== 'cat' && !(t.limit > 0))) return '';
    const pos = (v) => Math.min(100, (v / scale) * 100);
    const marks = [];
    if (t.kind === 'cat') { marks.push(['ql', 'Lage drempel', t.ql]); marks.push(['qh', 'Hoge drempel', t.qh]); }
    if (t.limit > 0) marks.push(['pm', limitLabel(t.key), t.limit]);
    const fillPct = t.ton > 0 ? Math.max(1.2, pos(t.ton)) : 0;
    return `<div class="svd-bar"><div class="svd-fill svd-${tileState(t)}" style="width:${fillPct}%"></div>
      ${marks.map(m => `<i class="svd-mk svd-mk-${m[0]}" style="left:${pos(m[2])}%"></i>`).join('')}</div>
      <div class="svd-legend">${marks.map(m => `<span><i class="svd-dot svd-mk-${m[0]}"></i>${m[1]} ${nf(m[2], m[2] >= 100 ? 0 : 1)} t</span>`).join('')}</div>`;
  }
  function tileHtml(t) {
    const st = tileState(t);
    const margin = t.limit > 0 ? t.limit - t.ton : null;
    return `<div class="svd-tile svd-t-${st}">
      <div class="svd-tl">${esc(t.title)}</div>
      <div class="svd-kg">${nf(t.kg)} kg</div>
      <div class="svd-ton">${tonTxt(t.ton)}</div>
      ${barHtml(t)}
      <div class="svd-permit">
        ${margin == null ? '<span class="svd-soft">geen limiet ingevuld</span>'
          : (margin >= 0 ? `<span class="svd-ok">marge ${nf(margin, 1)} ton onder ${limitLabel(t.key).toLowerCase()} (${nf(t.limit * 1000)} kg)</span>` : `<span class="svd-bad">⚠ ${nf(-margin, 1)} ton BOVEN ${limitLabel(t.key).toLowerCase()} (${nf(t.limit * 1000)} kg)</span>`)}
      </div>
    </div>`;
  }

  /* statusbalk over de volle breedte: groen -> rood, markering = meest kritische limiet */
  function meterModel(res) {
    let items = limitItems(res).filter(i => i.limitTon > 0);
    let basis = 'limiet';
    if (!items.length) {
      basis = 'hoge drempel';
      items = res.cats.filter(c => c.ton > 0).map(c => ({ key: c.code, type: 'cat', ton: c.ton, limitTon: c.qh, ratio: c.ton / c.qh, margin: c.qh - c.ton }));
    }
    items.sort((a, b) => b.ratio - a.ratio);
    return { items, top: items[0] || null, basis };
  }
  function meterHtml(res) {
    const m = meterModel(res);
    const r = m.top ? m.top.ratio : 0;
    const SCALE = 1.2;
    const pos = (v) => Math.min(100, Math.max(0, v / SCALE * 100));
    const txt = m.top
      ? `Meest kritisch: <b>${esc(keyName(m.top.key))}</b> — ${tonTxt(m.top.ton)} van ${nf(m.top.limitTon, m.top.limitTon >= 100 ? 0 : 1)} ton ${m.basis} · ${m.top.margin >= 0 ? 'marge ' + nf(m.top.margin, 1) + ' ton' : '<span class="svd-bad">' + nf(-m.top.margin, 1) + ' ton BOVEN</span>'}`
      : 'Nog geen hoeveelheden om te beoordelen.';
    return `<div class="svd-meter" role="img" aria-label="Statusbalk">
        <div class="svd-meter-bar"></div>
        <i class="svd-meter-tick" style="left:${pos(0.9)}%"></i><i class="svd-meter-tick svd-t100" style="left:${pos(1)}%"></i>
        <i class="svd-meter-mk" style="left:${pos(r)}%"></i>
      </div>
      <div class="svd-meter-scale"><span style="left:0">0</span><span style="left:${pos(0.9)}%">90% · let op</span><span style="left:${pos(1)}%">100% = ${m.basis}</span></div>
      <div class="svd-meter-txt">${txt}</div>`;
  }

  /* Som E1 + E2 = rubriek E (q/QL en q/QH): de waarde die < 1 moet blijven */
  function eSumHtml(res) {
    const l = res.sum.E.l, h = res.sum.E.h;
    const c = (v) => v >= 1 ? 'svd-p-red' : (v >= 0.9 ? 'svd-p-amber' : 'svd-p-green');
    return `<div class="svd-esum"><b>Som E1 + E2</b> (${tonTxt(res.grpTon['E1+E2'])}): lage drempel <span class="svd-pill ${c(l)}">${f3(l)} ${cmpTxt(l)}</span> · hoge drempel <span class="svd-pill ${c(h)}">${f3(h)} ${cmpTxt(h)}</span></div>`;
  }
  function overallTitle(res) {
    return { hoog: 'Seveso-status: boven de hoge drempel', laag: 'Seveso-status: boven de lage drempel', opgelet: 'Seveso-status: nadert de lage drempel', niet: 'Seveso-status: onder de lage drempel' }[res.overall];
  }
  function overallSub(res) {
    const key = res.overall === 'hoog' ? 'h' : 'l';
    const parts = [];
    ['H', 'P', 'E'].forEach(r => {
      if (res.sum[r][key] >= (res.overall === 'opgelet' ? 0.9 : 1)) {
        const codes = [...res.groups[r].values()].filter(g => g.ton > 0).map(g => g.label);
        parts.push(RUB_NAME[r].toLowerCase() + ' (' + codes.join(' en ') + ')');
      }
    });
    const catOver = res.cats.filter(c => (key === 'h' ? c.vh : c.vl) >= 1).map(c => c.code);
    if (!parts.length && catOver.length) parts.push('categorie ' + catOver.join(', '));
    return parts.length ? 'Bepaald door: ' + parts.join('; ') + '.' : 'Alle sommen (q/Q) blijven onder 1.';
  }
  function statusHtml(res) {
    const meta = data.meta;
    const tiles = dashTiles(res);
    const sumTxt = ['H', 'P', 'E'].map(r => `<span class="svd-pill svd-p-${res.sum[r].h >= 1 ? 'red' : (res.sum[r].l >= 1 ? 'amber' : 'green')}">${r}: ${f3(res.sum[r].l)} / ${f3(res.sum[r].h)}</span>`).join(' ');
    const src = meta.source ? `de voorraad uit de PDF <b>‘${esc(meta.source)}’</b>${meta.importedAt ? ' (geïmporteerd ' + esc(meta.importedAt.slice(0, 10)) + ')' : ''}` : 'de ingevoerde inventaris';
    return `
      <div class="svd-card svd-${res.overall}">
        <div class="svd-head">
          <div class="svd-ico">${res.overall === 'niet' ? '✓' : '⚠'}</div>
          <div><div class="svd-title">${overallTitle(res)}</div><div class="svd-sub">${esc(overallSub(res))}</div></div>
        </div>
        ${eSumHtml(res)}
        ${meterHtml(res)}
        <div class="svd-sums"><span>Som q/QL / q/QH (moet &lt; 1):</span> ${sumTxt}</div>
        ${tiles.length ? `<div class="svd-grid">${tiles.map(tileHtml).join('')}</div>` : '<div class="svd-soft" style="padding:12px 0">Nog geen hoeveelheden met een categorie of VLAREM-rubriek.</div>'}
        <div class="svd-note">ⓘ Op basis van ${src}: ${res.okCount} OK · ${res.nokCount} NOK · ${data.items.length - res.foundCount} nog niet gecontroleerd — basis: <b>${MODES[meta.mode]}</b>, ${nf(res.totalKg)} kg in berekening. Dit is niet noodzakelijk het vergunde maximum — voor de Seveso-bepaling telt dat maximum.</div>
        <a href="#svCalc" class="svd-jump" data-action="sv-jump">↓ Naar de berekening met formules</a>
      </div>`;
  }

  /* ---------------- limieten-kaart (invulvakken) ---------------- */
  function limitsHtml(res) {
    const keys = Object.keys(data.meta.limits || {});
    const row = (k) => `<div class="sv-limrow"><span class="sv-limlbl">${esc(keyName(k))}</span>
      <input type="number" inputmode="decimal" step="any" min="0" data-sv="limit" data-key="${esc(k)}" value="${limitKg(k) > 0 ? esc(limitKg(k)) : ''}" placeholder="kg"><span class="sv-soft">kg</span>
      ${keyType(k) === 'grp' ? '' : `<button type="button" class="icon-btn small" data-action="sv-limit-del" data-key="${esc(k)}" title="Verwijderen">🗑</button>`}</div>`;
    const catKeys = keys.filter(k => keyType(k) === 'cat').sort((a, b) => a.localeCompare(b, 'nl', { numeric: true }));
    const vlKeys = keys.filter(k => keyType(k) === 'vl').sort((a, b) => a.localeCompare(b, 'nl', { numeric: true }));
    const suggestions = [...CATS.map(c => c.code), ...res.vlarem.map(v => v.code)].filter(k => !keys.includes(k));
    return `<details class="card sv-legend"><summary><b>⚙️ Limieten &amp; vergunning (kg)</b></summary>
      <p class="sv-hint">Vul je limieten in kg in (zoals in je andere systeem). De statusbalk en de tegels vergelijken de hoeveelheden hiermee; bij 90% verschijnt een waarschuwing. Standaard staan de waarden uit je printscreen.</p>
      <h4 class="sv-limh">Vergund per groep</h4>${Object.keys(GROUPS).map(row).join('')}
      <h4 class="sv-limh">Seveso Max per categorie</h4>${catKeys.map(row).join('') || '<div class="sv-soft">geen</div>'}
      <h4 class="sv-limh">Vergund per VLAREM-rubriek</h4>${vlKeys.map(row).join('') || '<div class="sv-soft">geen</div>'}
      <div class="sv-limrow" style="margin-top:10px"><input type="text" id="svLimNew" list="svLimList" placeholder="categorie (bv. E1) of rubriek (bv. 17.3.8)" style="flex:1">
        <datalist id="svLimList">${suggestions.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
        <button type="button" class="btn secondary" data-action="sv-limit-add">＋ Limiet toevoegen</button></div>
    </details>`;
  }

  /* ---------------- waarschuwing bij 90% / overschrijding ---------------- */
  function checkAlerts(res) {
    if (state.view !== 'seveso' || !document.getElementById('svStatus')) return;
    const hot = limitItems(res).filter(i => i.ton > 0 && i.ratio >= 0.9);
    const tag = (i) => i.key + (i.ratio >= 1 ? '!' : '');
    const live = new Set(hot.map(tag));
    [...ui.alerted].forEach(k => { if (!live.has(k)) ui.alerted.delete(k); });
    const fresh = hot.filter(i => !ui.alerted.has(tag(i)));
    if (!fresh.length) return;
    fresh.forEach(i => ui.alerted.add(tag(i)));
    showAlert(fresh);
  }
  function showAlert(items) {
    const old = document.getElementById('svAlert'); if (old) old.remove();
    const over = items.some(i => i.ratio >= 1);
    const body = items.map(i => {
      const who = contributors(i.key, data.meta.mode).slice(0, 5).map(c => `${esc(c.it.name)} (${nf(c.kg)} kg)`).join(', ');
      return `<div class="svm-item"><b>${esc(keyName(i.key))}</b>: ${tonTxt(i.ton)} van ${nf(i.limitTon, i.limitTon >= 100 ? 0 : 1)} ton ${limitLabel(i.key).toLowerCase()} — ${i.margin >= 0 ? 'nog ' + nf(i.margin, 1) + ' ton marge' : '<span class="svd-bad">' + nf(-i.margin, 1) + ' ton BOVEN de limiet</span>'}${who ? `<div class="svm-who">Producten: ${who}</div>` : ''}</div>`;
    }).join('');
    const el = document.createElement('div'); el.id = 'svAlert'; el.className = 'svm-overlay';
    el.innerHTML = `<div class="svm-box ${over ? 'svm-red' : 'svm-amber'}" role="alertdialog">
      <div class="svm-title">${over ? '⛔ Limiet overschreden' : '⚠️ Let op: bijna aan de limiet'}</div>${body}
      <button type="button" class="btn primary" id="svAlertOk">OK, begrepen</button></div>`;
    document.body.appendChild(el);
    el.querySelector('#svAlertOk').onclick = () => el.remove();
  }

  function calcHtml(res) {
    const blocks = ['H', 'P', 'E'].map(r => {
      const parts = ['l', 'h'].map(k => {
        const p = formulaParts(res, r, k);
        const v = p.total;
        return `<div class="sv-fline">
          <div class="sv-fname">${k === 'l' ? 'Lage drempel' : 'Hoge drempel'} — ${p.name}</div>
          ${p.empty ? '<code>geen stoffen in deze rubriek</code>' : `<code>${esc(p.terms)}</code><code>= ${esc(p.values)}</code>`}
          <div class="sv-fres">= <b class="${vcls(v)}">${f3(v)}</b> <span class="${vcls(v)}">${cmpTxt(v)} → ${v >= 1 ? 'drempel BEREIKT' : 'onder de drempel'}</span></div>
        </div>`;
      }).join('');
      return `<div class="sv-fblock"><div class="sv-ftitle">Rubriek ${r} — ${RUB_NAME[r]}</div>${parts}</div>`;
    }).join('');

    const used = res.cats.filter(c => c.ton > 0);
    const catRows = used.map(c => `<tr><td><b>${c.code}</b></td><td class="sv-l">${esc(c.label)}</td>
      <td>${nf(c.ton, 3)}</td><td>${nf(c.ql)}</td><td class="${vcls(c.vl)}">${f3(c.vl)}</td><td>${nf(c.qh)}</td><td class="${vcls(c.vh)}">${f3(c.vh)}</td></tr>`).join('');
    const vlRows = res.vlarem.filter(v => v.kg > 0).map(v => `<tr><td><b>${esc(v.code)}</b></td><td>${nf(v.kg)}</td><td>${nf(v.kg / 1000, 3)}</td><td>${v.n}</td></tr>`).join('');

    return `
      <h2 class="section-title" id="svCalc" style="padding-left:0">Berekening (waarde moet &lt; 1 blijven)</h2>
      <div class="card"><h3>Sommatieregel per rubriek</h3>
        <p class="sv-hint" style="margin-top:0">Σ q/Q = (ton stof 1 / drempel) + (ton stof 2 / drempel) + … per rubriek. Per stof geldt binnen een rubriek de laagste drempel van de gekozen categorieën. Waarde ≥ 1 = drempel bereikt.</p>
        <div class="sv-scroll">${blocks}</div>
      </div>
      <div class="card"><h3>Elke categorie apart getoetst (ton / drempel)</h3>
        ${used.length ? `<div class="sv-scroll"><table class="sv-table"><thead><tr><th>Cat.</th><th>Omschrijving</th><th>Ton</th><th>QL</th><th>Ton / QL</th><th>QH</th><th>Ton / QH</th></tr></thead><tbody>${catRows}</tbody></table></div>`
          : '<div class="empty">Nog geen stoffen met een categorie.</div>'}
        <p class="sv-hint">Is Ton / QL ≥ 1 of Ton / QH ≥ 1 voor één categorie, dan is die drempel op zichzelf al bereikt. Kleur: groen &lt; 0,9 · oranje 0,9 tot &lt; 1 · rood ≥ 1.</p>
      </div>
      <div class="card"><h3>Totaal per VLAREM-rubriek (17.x)</h3>
        ${vlRows ? `<div class="sv-scroll"><table class="sv-table"><thead><tr><th>Rubriek</th><th>kg</th><th>ton</th><th># stoffen</th></tr></thead><tbody>${vlRows}</tbody></table></div>`
          : '<div class="empty">Geen VLAREM-rubrieken ingevuld.</div>'}
        <p class="sv-hint">Een stof met meerdere rubrieken telt in elke rubriek mee (totalen mogen dus niet worden opgeteld).</p>
      </div>`;
  }

  function refreshDash() {
    const res = calc(data.items, data.meta.mode);
    const st = document.getElementById('svStatus'); if (st) st.innerHTML = statusHtml(res);
    const c = document.getElementById('svCalcWrap'); if (c) c.innerHTML = calcHtml(res);
    const lm = document.getElementById('svLimitsWrap'); if (lm && !lm.contains(document.activeElement)) lm.innerHTML = limitsHtml(res);
    checkAlerts(res);
  }

  /* ---------------- UI: lijst ---------------- */
  function chips(it, r) {
    return CATS.filter(c => c.r === r).map(c =>
      `<button type="button" class="chip ${it.cat[r].includes(c.code) ? 'active' : ''}" data-action="sv-cat" data-id="${it.id}" data-code="${c.code}" title="${esc(c.label)} (QL ${nf(c.ql)} / QH ${nf(c.qh)} ton)">${c.code}</button>`).join('');
  }
  function subText(it) {
    const inv = num(it.kg);
    const un = [it.un ? 'UN ' + it.un : '', it.adr ? 'ADR ' + it.adr : '', it.vg ? 'VG ' + it.vg : ''].filter(Boolean).join(' · ');
    let t = (un ? un + ' — ' : '') + 'Inventaris: ' + nf(inv) + ' kg';
    if (it.kgFound !== null && it.kgFound !== '' && num(it.kgFound) !== inv) { const d = num(it.kgFound) - inv; t += ' · gecorrigeerd: ' + nf(num(it.kgFound)) + ' kg · Δ ' + (d > 0 ? '+' : '') + nf(d) + ' kg'; }
    return t;
  }

  function ghsRow(it) {
    if (!it.ghs.length) return '';
    return it.ghs.map(g => ghsIcons[g] ? `<img class="sv-ghs" src="${ghsIcons[g]}" alt="${g}" title="${g}">` : `<span class="sv-ghs-t">${g.replace('GHS', '')}</span>`).join('');
  }
  function itemHtml(it) {
    const open = ui.open === it.id;
    const badges = ['H', 'P', 'E', 'O'].flatMap(r => it.cat[r]).map(c => `<span class="sv-badge sv-b-${CAT[c].r}">${c}</span>`).join('');
    let body = '';
    if (open) {
      const ws = warnings(it);
      body = `
      <div class="sv-body">
        <div class="field"><label>Productnaam</label><input type="text" data-sv="1" data-f="name" value="${esc(it.name)}" placeholder="bv. Hydradd AO10"></div>
        <label class="sv-externrow"><input type="checkbox" data-sv="1" data-f="extern" ${it.extern ? 'checked' : ''}> Extern product (customer stock) <span class="sv-ext">EXT</span></label>
        <div class="sv-grid2">
          <div class="field"><label>Inventaris — hoeveelheid (kg)</label><input type="number" inputmode="decimal" step="any" min="0" data-sv="1" data-f="kg" value="${num(it.kg) ? esc(it.kg) : ''}"></div>
          <div class="field"><label>Liters (optioneel)</label><input type="number" inputmode="decimal" step="any" min="0" data-sv="1" data-f="liters" value="${it.liters == null ? '' : esc(it.liters)}"></div>
        </div>
        <div class="field"><label>VLAREM-rubrieken</label><input type="text" data-sv="1" data-f="vlarem" value="${esc(it.vlarem)}" placeholder="bv. 17.3.6, 17.3.7, 17.3.8"></div>
        <div class="field"><label>Alle H-zinnen (en EUH)</label><input type="text" data-sv="1" data-f="allH" value="${esc(it.allH)}" placeholder="bv. H226, H304, H410"></div>
        <div class="field"><label>GHS-pictogrammen (SDS rubriek 2)</label>
          <div class="chip-row">${GHS.map(g => `<button type="button" class="chip ${it.ghs.includes(g[0]) ? 'active' : ''}" data-action="sv-ghs" data-id="${it.id}" data-code="${g[0]}">${ghsIcons[g[0]] ? `<img class="sv-ghs" src="${ghsIcons[g[0]]}" alt="">` : ''}${g[0]} ${g[1]}</button>`).join('')}</div></div>
        ${RUBRICS.map(R => `<div class="field"><label>${R.title}</label><div class="chip-row">${chips(it, R.r)}</div></div>`).join('')}
        <div class="sv-grid3">
          <div class="field"><label>UN-nummer</label><input type="text" data-sv="1" data-f="un" value="${esc(it.un)}"></div>
          <div class="field"><label>ADR-klasse</label><input type="text" data-sv="1" data-f="adr" value="${esc(it.adr)}"></div>
          <div class="field"><label>Verpakkingsgroep</label><input type="text" data-sv="1" data-f="vg" value="${esc(it.vg)}"></div>
        </div>
        <div class="field"><label>SDS-referentie (naam / versie / datum)</label><input type="text" data-sv="1" data-f="sds" value="${esc(it.sds)}"></div>
        <div class="field"><label>Opmerking</label><textarea rows="2" data-sv="1" data-f="opm">${esc(it.opm)}</textarea></div>
        <details class="sv-details"><summary>Benoemde stof met eigen drempelwaarden (optioneel)</summary>
          <div class="sv-grid3">
            <div class="field"><label>Rubriek</label><select data-sv="1" data-f="customRubric"><option value="">—</option>${['H', 'P', 'E'].map(r => `<option value="${r}" ${it.customRubric === r ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
            <div class="field"><label>Lage drempel (ton)</label><input type="number" inputmode="decimal" step="any" data-sv="1" data-f="customQL" value="${it.customQL == null ? '' : esc(it.customQL)}"></div>
            <div class="field"><label>Hoge drempel (ton)</label><input type="number" inputmode="decimal" step="any" data-sv="1" data-f="customQH" value="${it.customQH == null ? '' : esc(it.customQH)}"></div>
          </div>
          <p class="sv-hint">Benoemde stoffen (deel 2 van bijlage 1) behouden hun eigen drempels in de som van de gekozen rubriek.</p>
        </details>
        ${ws.length ? `<div class="sv-warn">${ws.map(x => '⚠️ ' + esc(x)).join('<br>')}</div>` : ''}
        <div class="sv-actions">
          <button type="button" class="btn tiny" data-action="sv-suggest-one" data-id="${it.id}">↻ Categorieën &amp; GHS uit H-zinnen</button>
          <button type="button" class="btn tiny" style="color:#c62828" data-action="sv-delete" data-id="${it.id}">🗑 Verwijderen</button>
        </div>
      </div>`;
    }
    return `
    <div class="sv-item ${open ? 'open' : ''} ${it.check === 'OK' ? 'found' : ''} ${it.check === 'NOK' ? 'nok' : ''}" data-sv-id="${it.id}">
      <div class="sv-head" data-action="sv-toggle" data-id="${it.id}">
        <div class="sv-chk" title="Komt de PDF overeen met de fysieke vaststelling?">
          <button type="button" class="sv-okb ${it.check === 'OK' ? 'on' : ''}" data-action="sv-chk" data-id="${it.id}" data-v="OK">OK</button>
          <button type="button" class="sv-nokb ${it.check === 'NOK' ? 'on' : ''}" data-action="sv-chk" data-id="${it.id}" data-v="NOK">NOK</button>
        </div>
        <div class="sv-name">${esc(it.name) || '<i>(nieuwe stof)</i>'}${it.extern ? ' <span class="sv-ext" title="Extern product (customer stock)">EXT</span>' : ''}
          <div class="sv-sub">${esc(subText(it))}</div>
          <div class="sv-badges">${badges}${ghsRow(it)}</div></div>
        <div class="sv-kgbox"><input type="number" inputmode="decimal" step="any" min="0" data-sv="1" data-f="kgFound" value="${it.kgFound === null || it.kgFound === '' ? '' : esc(it.kgFound)}" placeholder="${esc(num(it.kg) || 'kg')}" title="Gecorrigeerde hoeveelheid (leeg = zoals in de PDF)"><span>kg</span></div>
      </div>${body}
    </div>`;
  }

  function listHtml() {
    if (!data.items.length) {
      return `<div class="card empty">Nog geen stoffen in de app. Importeer je productlijst (PDF) hierboven, of voeg stoffen manueel toe met “＋ Stof toevoegen”.</div>`;
    }
    const q = ui.filter.trim().toLowerCase();
    const list = sorted().filter(it => {
      if (ui.show === 'ok' && it.check !== 'OK') return false;
      if (ui.show === 'nok' && it.check !== 'NOK') return false;
      if (ui.show === 'niet' && it.check) return false;
      return !q || String(it.name).toLowerCase().includes(q) || it.allH.toLowerCase().includes(q) || ['H', 'P', 'E', 'O'].some(r => it.cat[r].join(' ').toLowerCase().includes(q));
    });
    return list.length ? list.map(itemHtml).join('') : '<div class="empty">Geen stoffen gevonden.</div>';
  }

  function importHtml() {
    const p = ui.imp;
    let panel = '';
    if (p) {
      const sample = (i) => p.rawRows.slice(0, 3).map(r => esc(r[i] || '')).filter(Boolean).join(' · ');
      const map = p.columns ? `<div class="sv-map"><div class="sv-hint" style="margin:6px 0">Kolomtoewijzing — klopt er iets niet (bv. geen kg)? Kies per kolom het juiste veld en tik “Opnieuw toepassen”.</div>
        ${p.columns.map((c, i) => `<div class="sv-maprow"><div class="sv-maplbl"><b>${esc(c.label)}</b><div class="sv-soft">${sample(i) || '—'}</div></div>
          <select data-sv="map" data-idx="${i}">${Object.entries(KEY_LABEL).map(([k, v]) => `<option value="${k}" ${p.mapping[i] === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>`).join('')}
        <button class="btn secondary" data-action="sv-import-reapply" style="margin-top:6px">↻ Opnieuw toepassen</button></div>` : '';
      const first = data.items.filter(i => i.src === 'pdf').slice(0, 6).map(i => `${esc(i.name)} — ${nf(i.kg)} kg`).join('<br>');
      panel = `<div class="sv-preview">
        <b>${p.count} stoffen overgenomen</b> uit “${esc(p.fileName)}” <span class="sv-soft">(${p.mode === 'kolommen' ? 'kolommen herkend' : 'enkel naam + eerste getal'}) — al opgeslagen</span>
        ${p.notes.length ? `<div class="sv-warn">${p.notes.map(n => '⚠️ ' + esc(n)).join('<br>')}</div>` : ''}
        ${first ? `<div class="sv-hint">Eerste stoffen:<br>${first}</div>` : ''}
        ${map}
        ${p.columns ? `<details class="sv-details"><summary>🛠 Diagnose (voor hulp bij een verkeerde import)</summary>
          <p class="sv-hint">Kopieer deze tekst en stuur ze door: daaruit zie ik hoe jouw PDF-tabel is opgebouwd.</p>
          <textarea readonly rows="7" id="svDiag" style="width:100%;font-size:11px">${esc(diagText(p))}</textarea>
          <button class="btn secondary" data-action="sv-diag-copy">📋 Kopieer diagnose</button></details>` : ''}
      </div>`;
    }
    const src = data.meta.source ? `<p class="sv-hint">Huidige inventaris: ${esc(data.meta.source)}${data.meta.importedAt ? ' · geïmporteerd ' + esc(data.meta.importedAt.slice(0, 10)) : ''}</p>` : '';
    return `<details class="card sv-legend" ${(!data.items.length || p) ? 'open' : ''}><summary><b>📥 Productlijst importeren (PDF)</b></summary>
      <p class="sv-hint">Kies je PDF met de opgeslagen producten: de gegevens (naam, kg, VLAREM-rubrieken, H-zinnen, UN/ADR/VG) worden meteen overgenomen en offline bewaard. “Customer stock” / “Own stock” verdwijnt uit de naam; externe producten krijgen een oranje <span class="sv-ext">EXT</span>-symbool. Eenmalig internet nodig voor de PDF-lezer.</p>
      <label class="btn secondary" style="display:inline-block">📄 PDF kiezen<input type="file" accept="application/pdf,.pdf" hidden data-sv="import"></label>
      <span id="svImportBusy" class="sv-soft"></span>
      ${src}${panel}
    </details>`;
  }
  function diagText(p) {
    const lines = ['bestand: ' + p.fileName, 'kolommen (label -> veld):'];
    p.columns.forEach((c, i) => lines.push('  ' + i + ': "' + c.label + '" -> ' + (p.mapping[i] || '(negeren)')));
    lines.push('eerste rijen:');
    p.rawRows.slice(0, 12).forEach(r => lines.push('  ' + JSON.stringify(r)));
    return lines.join('\n');
  }
  function ghsHtml() {
    const own = Object.keys(ghsCustom).length;
    return `<details class="card sv-legend"><summary><b>🖼 GHS-pictogrammen</b> <span class="sv-soft">(standaard ingebouwd${own ? ' · ' + own + ' eigen' : ''})</span></summary>
      <p class="sv-hint">De 9 standaardpictogrammen zitten in de app en verschijnen bij elk product en in de PDF. Wil je er één vervangen? Upload een eigen afbeelding (PNG, JPG of SVG), één voor één of meerdere tegelijk met GHS01 … GHS09 in de bestandsnaam.</p>
      <label class="btn secondary" style="display:inline-block">📁 Meerdere vervangen<input type="file" accept="image/*" multiple hidden data-sv="ghsMulti"></label>
      <div class="sv-ghsgrid">${GHS.map(g => `<label class="sv-ghsslot" title="${g[0]} ${g[1]}">
        ${ghsIcons[g[0]] ? `<img src="${ghsIcons[g[0]]}" alt="${g[0]}">` : '<span class="sv-ghsempty">+</span>'}
        <span>${g[0]}<br><small>${g[1]}${ghsCustom[g[0]] ? ' · eigen' : ''}</small></span><input type="file" accept="image/*" hidden data-sv="ghsOne" data-code="${g[0]}"></label>`).join('')}</div>
      ${own ? '<button class="link-btn" style="margin-left:0" data-action="sv-ghs-clear">Eigen pictogrammen verwijderen (terug naar standaard)</button>' : ''}
    </details>`;
  }
  function fileToIcon(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file); const img = new Image();
      img.onload = () => {
        const S = 128; const c = document.createElement('canvas'); c.width = S; c.height = S;
        const w = img.naturalWidth || img.width || S, h = img.naturalHeight || img.height || S; const k = Math.min(S / w, S / h);
        c.getContext('2d').drawImage(img, (S - w * k) / 2, (S - h * k) / 2, w * k, h * k);
        URL.revokeObjectURL(url); resolve(c.toDataURL('image/png'));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Afbeelding niet leesbaar')); };
      img.src = url;
    });
  }
  async function saveGhs(files, code) {
    let n = 0;
    for (const f of files) {
      let c = code;
      if (!c) { const m = f.name.match(/ghs\s*[-_ ]?0?([1-9])/i) || f.name.match(/(?:^|[^\d])0?([1-9])(?:[^\d]|$)/); if (m) c = 'GHS0' + m[1]; }
      if (!c) continue;
      try { ghsCustom[c] = await fileToIcon(f); n++; } catch (e) { console.error(e); }
    }
    applyGhs();
    await QHSE_DB.setSetting('seveso2_ghs', ghsCustom);
    renderPage();
    toast(n ? n + ' pictogram(men) opgeslagen ✓' : 'Geen pictogram herkend: noem de bestanden GHS01 … GHS09');
  }
  function refreshImport() { const e = document.getElementById('svImportWrap'); if (e) e.innerHTML = importHtml(); }

  function filterChips() {
    const n = data.items.length, ok = data.items.filter(i => i.check === 'OK').length, nok = data.items.filter(i => i.check === 'NOK').length;
    return [['alle', 'Alle (' + n + ')'], ['ok', 'OK (' + ok + ')'], ['nok', 'NOK (' + nok + ')'], ['niet', 'Nog te controleren (' + (n - ok - nok) + ')']]
      .map(x => `<button type="button" class="chip ${ui.show === x[0] ? 'active' : ''}" data-action="sv-show" data-show="${x[0]}">${x[1]}</button>`).join('');
  }
  function toolsHtml() {
    const m = data.meta;
    return `
      <div class="card">
        <h3>Controle / rondgang</h3>
        <div class="sv-grid3">
          <div class="field"><label>Datum</label><input type="date" data-sv="meta" data-m="datum" value="${esc(m.datum)}"></div>
          <div class="field"><label>Uitgevoerd door</label><input type="text" data-sv="meta" data-m="door" value="${esc(m.door)}"></div>
          <div class="field"><label>Berekenen met</label>
            <select data-sv="meta" data-m="mode">${Object.entries(MODES).map(([k, v]) => `<option value="${k}" ${m.mode === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        </div>
        <div class="field"><label>Opmerking rondgang</label><textarea rows="2" data-sv="meta" data-m="opm">${esc(m.opm)}</textarea></div>
        <p class="sv-hint" style="margin:0 0 8px">Controleer per stof of de PDF overeenkomt met de fysieke vaststelling: tik <b>OK</b> of <b>NOK</b>. Bij NOK vul je rechts de juiste kg in (leeg = zoals in de PDF). <b>Volledige inventaris</b> = alle stoffen, met jouw correcties; <b>Enkel gecontroleerde stoffen</b> = alleen stoffen met OK of NOK.</p>
        <div class="sv-toolbtns">
          <button class="btn primary" data-action="sv-save">💾 Opslaan</button>
          <button class="btn secondary" data-action="sv-pdf">📄 PDF (A4 liggend)</button>
          <button class="btn secondary" data-action="sv-xlsx">📊 Excel-export</button>
          <button class="btn secondary" data-action="sv-reset-rondgang">↺ Controle wissen</button>
        </div>
      </div>
      <div class="card sv-tools">
        <input type="search" id="svSearch" data-sv="search" placeholder="Zoek stof, H-zin of categorie…" value="${esc(ui.filter)}">
        <div class="chip-row" style="margin-bottom:8px">
          ${filterChips()}
        </div>
        <div class="sv-toolbtns">
          <button class="btn secondary" data-action="sv-add">＋ Stof toevoegen</button>
          <button class="btn secondary" data-action="sv-suggest-all">↻ Categorieën &amp; GHS aanvullen uit H-zinnen</button>
        </div>
      </div>`;
  }

  function legendHtml() {
    return `<details class="card sv-legend"><summary><b>Legenda categorieën en drempelwaarden (ton)</b></summary>
      <div class="sv-scroll"><table class="sv-table"><thead><tr><th>Cat.</th><th>Omschrijving</th><th>QL</th><th>QH</th></tr></thead><tbody>
      ${CATS.map(c => `<tr><td><b>${c.code}</b></td><td class="sv-l">${esc(c.label)}</td><td>${nf(c.ql)}</td><td>${nf(c.qh)}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="sv-hint">Drempelwaarden volgens bijlage 1 deel 1 van het Samenwerkingsakkoord (Seveso III). Controleer bij twijfel de officiële tekst. Hulpmiddel, geen juridische Seveso-bepaling: laat de indeling bevestigen door je milieucoördinator/bevoegde overheid. Reken met de maximaal vergunde hoeveelheden.</p>
    </details>`;
  }

  async function open() { await load(); state.view = 'seveso'; render(); }

  function renderPage() {
    const res = calc(data.items, data.meta.mode);
    $app.innerHTML = `
      <header class="topbar">
        <button class="icon-btn ghost-btn" data-action="go-home" title="Terug">⬅</button>
        <div class="brand">${logoImg('brand-logo')}<span class="brand-sub">Opslag gevaargoed · Seveso</span></div>
        <span class="icon-btn ghost-btn spacer"></span>
      </header>
      <div class="sv-wrap">
        <div id="svStatus">${statusHtml(res)}</div>
        <div id="svLimitsWrap">${limitsHtml(res)}</div>
        <div id="svImportWrap">${importHtml()}</div>
        ${ghsHtml()}
        ${toolsHtml()}
        <h2 class="section-title" style="padding-left:0" id="svCount">Inventaris (${data.items.length} stoffen, alfabetisch)</h2>
        <div id="svList">${listHtml()}</div>
        <div id="svCalcWrap">${calcHtml(res)}</div>
        ${legendHtml()}
        <button class="link-btn" style="width:100%;margin-left:0" data-action="sv-wipe">🗑 Hele inventaris wissen</button>
      </div>`;
    bindGlobal();
    checkAlerts(res);
  }
  function refreshList() {
    const l = document.getElementById('svList'); if (l) l.innerHTML = listHtml();
    const c = document.getElementById('svCount'); if (c) c.textContent = 'Inventaris (' + data.items.length + ' stoffen, alfabetisch)';
  }

  /* ---------------- events (aangeroepen vanuit app.js) ---------------- */
  async function onClick(btn, e) {
    const action = btn.dataset.action;
    if (e.target.closest('input, select, textarea, label')) return true;
    const it = btn.dataset.id ? byId(btn.dataset.id) : null;

    if (action === 'sv-open') { await open(); return true; }
    if (action === 'sv-jump') { e.preventDefault(); const t = document.getElementById('svCalc'); if (t) t.scrollIntoView({ behavior: 'smooth' }); return true; }
    if (action === 'sv-toggle') { ui.open = ui.open === it.id ? null : it.id; refreshList(); return true; }
    if (action === 'sv-chk') {
      const v = btn.dataset.v; it.check = it.check === v ? '' : v; it.found = !!it.check;
      const wrap = btn.closest('[data-sv-id]'); if (wrap) syncRow(wrap, it);
      saveSoon(); refreshDash(); refreshCounts();
      if (it.check === 'NOK' && wrap) { const k = wrap.querySelector('.sv-head [data-f="kgFound"]'); if (k && k.value === '') k.focus(); }
      return true;
    }
    if (action === 'sv-show') { ui.show = btn.dataset.show; renderPage(); return true; }
    if (action === 'sv-add') {
      const n = emptyItem(); data.items.push(n); ui.open = n.id; ui.filter = ''; ui.show = 'alle';
      saveSoon(); renderPage();
      const el = document.querySelector(`[data-sv-id="${n.id}"] [data-f="name"]`); if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); }
      return true;
    }
    if (action === 'sv-delete') {
      if (!confirm('Deze stof verwijderen uit de inventaris?')) return true;
      data.items = data.items.filter(i => i.id !== it.id); ui.open = null; saveSoon(); refreshList(); refreshDash(); return true;
    }
    if (action === 'sv-cat') {
      const c = CAT[btn.dataset.code]; const arr = it.cat[c.r];
      const i = arr.indexOf(c.code); if (i >= 0) arr.splice(i, 1); else arr.push(c.code);
      saveSoon(); refreshList(); refreshDash(); return true;
    }
    if (action === 'sv-ghs') {
      const i = it.ghs.indexOf(btn.dataset.code); if (i >= 0) it.ghs.splice(i, 1); else it.ghs.push(btn.dataset.code);
      it.ghs.sort(); saveSoon(); refreshList(); return true;
    }
    if (action === 'sv-suggest-one') { applySuggest(it); saveSoon(); refreshList(); refreshDash(); toast('Aangevuld — controleer op het SDS'); return true; }
    if (action === 'sv-suggest-all') {
      if (!confirm('Voor alle stoffen de categorieën en GHS-pictogrammen aanvullen op basis van de H-zinnen? Bestaande keuzes blijven behouden; controleer het resultaat op het SDS.')) return true;
      data.items.forEach(applySuggest); saveSoon(); refreshList(); refreshDash(); toast('Aangevuld'); return true;
    }
    if (action === 'sv-limit-add') {
      const inp = document.getElementById('svLimNew'); const k = (inp && inp.value || '').trim().toUpperCase().replace(/\s+/g, '');
      const ok = CAT[k] || GROUPS[k] || /^\d{1,2}(\.\d+)+$/.test(k);
      if (!ok) { toast('Geef een categorie (bv. E1) of VLAREM-rubriek (bv. 17.3.8) op'); return true; }
      if (!(k in data.meta.limits)) data.meta.limits[k] = 0;
      saveSoon(); const lm = document.getElementById('svLimitsWrap'); if (lm) lm.innerHTML = limitsHtml(calc(data.items, data.meta.mode));
      const first = document.querySelector(`#svLimitsWrap [data-key="${k}"]`); if (first) first.focus(); return true;
    }
    if (action === 'sv-limit-del') { delete data.meta.limits[btn.dataset.key]; saveSoon(); refreshDash(); const lm = document.getElementById('svLimitsWrap'); if (lm) lm.innerHTML = limitsHtml(calc(data.items, data.meta.mode)); return true; }
    if (action === 'sv-ghs-clear') {
      if (!confirm('Je eigen geüploade pictogrammen verwijderen en terug de standaardpictogrammen gebruiken?')) return true;
      ghsCustom = {}; applyGhs(); await QHSE_DB.setSetting('seveso2_ghs', ghsCustom); renderPage(); return true;
    }
    if (action === 'sv-save') { await persist(); toast('Opgeslagen (offline) ✓'); return true; }
    if (action === 'sv-reset-rondgang') {
      if (!confirm('Alle OK/NOK-beoordelingen en gecorrigeerde hoeveelheden wissen? De inventaris zelf blijft staan.')) return true;
      data.items.forEach(i => { i.found = false; i.check = ''; i.kgFound = null; }); await persist(); renderPage(); return true;
    }
    if (action === 'sv-wipe') {
      if (!confirm('De volledige inventaris uit de app wissen? Je kan nadien opnieuw een PDF importeren.')) return true;
      { const keep = data.meta.limits; data = emptyData(); data.meta.limits = keep; } ui.open = null; ui.imp = null; await persist(); renderPage(); return true;
    }
    if (action === 'sv-diag-copy') {
      const ta = document.getElementById('svDiag');
      if (ta) { ta.select(); try { if (navigator.clipboard) await navigator.clipboard.writeText(ta.value); else document.execCommand('copy'); toast('Diagnose gekopieerd'); } catch (e) { document.execCommand('copy'); toast('Diagnose gekopieerd'); } }
      return true;
    }
    if (action === 'sv-import-reapply') { await reapplyMapping(); return true; }
    if (action === 'sv-map') return true;
    if (action === 'sv-pdf') { try { makePdf(); } catch (err) { console.error(err); toast('PDF maken mislukt'); } return true; }
    if (action === 'sv-xlsx') { await makeXlsx(); return true; }
    return false;
  }

  function syncRow(wrap, it) {
    wrap.classList.toggle('found', it.check === 'OK');
    wrap.classList.toggle('nok', it.check === 'NOK');
    wrap.querySelectorAll('.sv-head [data-action="sv-chk"]').forEach(b => b.classList.toggle('on', it.check === b.dataset.v));
    const sub = wrap.querySelector('.sv-sub'); if (sub) sub.textContent = subText(it);
    const ph = wrap.querySelector('.sv-head [data-f="kgFound"]'); if (ph) ph.placeholder = num(it.kg) || 'kg';
  }

  function onField(e) {
    const el = e.target;
    const t = el.dataset.sv;
    if (t === 'search') { ui.filter = el.value; if (e.type === 'input') refreshList(); return true; }
    if (t === 'import') { if (e.type === 'change') importFile(el); return true; }
    if (t === 'map') { if (ui.imp && ui.imp.mapping) ui.imp.mapping[Number(el.dataset.idx)] = el.value; return true; }
    if (t === 'ghsOne' || t === 'ghsMulti') {
      if (e.type === 'change' && el.files && el.files.length) { const files = Array.from(el.files); el.value = ''; saveGhs(files, t === 'ghsOne' ? el.dataset.code : null); }
      return true;
    }
    if (t === 'limit') {
      const k = el.dataset.key; const v = num(el.value);
      if (v > 0) data.meta.limits[k] = v; else if (GROUPS[k]) delete data.meta.limits[k]; else data.meta.limits[k] = 0;
      saveSoon(); if (e.type === 'change') refreshDash(); return true;
    }
    if (t === 'meta') {
      const m = el.dataset.m; data.meta[m] = el.value; saveSoon();
      if (m === 'mode') refreshDash();
      return true;
    }
    const wrap = el.closest('[data-sv-id]'); if (!wrap) return true;
    const it = byId(wrap.dataset.svId); if (!it) return true;
    const f = el.dataset.f;
    if (f === 'extern') { it.extern = el.checked; saveSoon(); refreshList(); return true; }
    if (f === 'kgFound') {
      it.kgFound = el.value === '' ? null : num(el.value);
      if (it.kgFound !== null && it.kgFound !== num(it.kg)) { it.check = 'NOK'; }          // afwijking -> NOK
      else if (it.kgFound !== null && !it.check) { it.check = 'OK'; }
      it.found = !!it.check;
      syncRow(wrap, it); saveSoon(); refreshDash(); refreshCounts(); return true;
    }
    if (f === 'kg') it.kg = num(el.value);
    else if (f === 'liters' || f === 'customQL' || f === 'customQH') it[f] = el.value === '' ? null : num(el.value);
    else it[f] = el.value;
    saveSoon();
    if (f === 'kg') { syncRow(wrap, it); refreshDash(); }
    if (['customRubric', 'customQL', 'customQH'].includes(f)) refreshDash();
    if ((f === 'name' || f === 'allH') && e.type === 'change') refreshList();
    return true;
  }
  function refreshCounts() {
    document.querySelectorAll('.sv-tools .chip-row').forEach(r => { if (r.querySelector('[data-action="sv-show"]')) r.innerHTML = filterChips(); });
  }

  /* =====================================================================
     PDF-IMPORT (pdf.js, lazy geladen)
     ===================================================================== */
  const PDFJS_VER = '3.11.174';
  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Kon ' + src + ' niet laden')); document.head.appendChild(s); });
  }
  async function loadPdfJs() {
    if (window.pdfjsLib && window.pdfjsLib.getDocument) return;
    const base = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/' + PDFJS_VER + '/';
    await loadScript(base + 'pdf.min.js');
    // worker via fetch -> blob: zo wordt hij door de service worker gecachet en werkt import ook later offline
    const txt = await (await fetch(base + 'pdf.worker.min.js')).text();
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([txt], { type: 'text/javascript' }));
  }
  async function extractPdf(file) {
    const buf = await file.arrayBuffer();
    const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
    const pages = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      pages.push(tc.items.filter(i => i.str && i.str.trim()).map(i => ({ str: i.str, x: i.transform[4], y: -i.transform[5], w: i.width || 0, h: i.height || Math.abs(i.transform[3]) || 8 })));
    }
    return pages;
  }

  const HDR = [
    ['name', /^(product(naam)?|naam|stof(fen)?|benaming|handelsnaam|artikel(en)?|omschrijving|description|item|material|materiaal)\b/i],
    ['kg', /\b(kg|hoeveelheid|voorraad|aantal|gewicht|massa|quantity|qty|saldo|inhoud|netto)\b/i],
    ['liters', /^(liters?|ltr|l|volume)\b/i],
    ['vlarem', /vlarem|rubriek/i],
    ['un', /^un(\b|[-\s.]?(nr|nummer|no))/i],
    ['adr', /adr|klasse/i],
    ['vg', /verpak|^v\.?g\.?$|^pg$/i],
    ['hzin', /h[-\s]?zin|zinnen|h-?statement|gevaar(s)?aanduiding/i],
    ['e1', /^e\s?1$/i],
    ['e2', /^e\s?2$/i]
  ];
  const KEY_LABEL = { '': '— negeren —', name: 'Productnaam', kg: 'Hoeveelheid (kg)', liters: 'Liters', vlarem: 'VLAREM-rubrieken', hzin: 'H-zinnen', un: 'UN-nummer', adr: 'ADR-klasse', vg: 'Verpakkingsgroep', e1: 'E1 (X)', e2: 'E2 (X)' };
  const hdrKey = (txt) => { const t = String(txt).trim(); for (const [k, re] of HDR) if (re.test(t)) return k; return null; };
  const STOCK_RE = /\b(customer|own)\s*stock\b/gi;
  const JUNK_RE = /^(\d{1,2}(\.\d+)+\s*[-–:]|indeling\b|opsplitsing\b|totaal\b|total\b|subtotaal\b|gedeelte\b|legende?\b)/i;

  function parseNL(s) {
    let t = String(s || '').replace(/kg|liters?|ltr|l\b/gi, '').replace(/\s/g, '');
    if (!/\d/.test(t)) return null;
    t = t.replace(/[^\d.,-]/g, '');
    if (/^-?\d{1,3}(,\d{3})+$/.test(t)) t = t.replace(/,/g, '');                // 12,825 = duizendtal
    else if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
    const n = parseFloat(t); return isFinite(n) ? n : null;
  }

  /* items per pagina -> lijnen -> chunks (cellen) */
  function buildLines(items) {
    const sortedI = items.slice().sort((a, b) => a.y - b.y || a.x - b.x);
    const lines = [];
    sortedI.forEach(it => {
      const tol = Math.max(2.2, (it.h || 8) * 0.35);
      let L = lines.find(l => Math.abs(l.y - it.y) <= tol);
      if (!L) { L = { y: it.y, items: [] }; lines.push(L); }
      L.items.push(it);
    });
    lines.sort((a, b) => a.y - b.y);
    lines.forEach(L => {
      L.items.sort((a, b) => a.x - b.x);
      const chunks = [];
      L.items.forEach(it => {
        const last = chunks[chunks.length - 1];
        const gap = last ? it.x - last.x2 : 0;
        const thr = Math.max(3.2, (it.h || 8) * 0.5);
        if (last && gap < thr) { last.str += (gap > 0.8 ? ' ' : '') + it.str.trim(); last.x2 = it.x + it.w; }
        else chunks.push({ str: it.str.trim(), x: it.x, x2: it.x + it.w });
      });
      L.chunks = chunks;
    });
    return lines;
  }

  /* Stap 1: tabel uit de PDF lezen -> kolommen + ruwe rijen (nog geen interpretatie) */
  function parsePdfPages(pages) {
    let canon = null;            // [{label,key}]
    const rawRows = [];
    pages.forEach((items) => {
      const lines = buildLines(items);
      let h = -1;
      for (let i = 0; i < lines.length; i++) {
        const keys = new Set(lines[i].chunks.map(c => hdrKey(c.str)).filter(Boolean));
        if (keys.size >= 2 && (keys.has('name') || keys.has('kg'))) { h = i; break; }
      }
      let geo = null, start = 0;
      if (h >= 0) {
        const cols = [];
        let last = h;
        const headerLike = (L) => L.chunks.every(c => c.str.length <= 28 && !/\d{2,}/.test(c.str)) && L.chunks.some(c => hdrKey(c.str) || /^\(.*\)$/.test(c.str));
        for (let j = h; j < Math.min(lines.length, h + 3); j++) {
          if (j > h && (lines[j].y - lines[last].y > 14 || !headerLike(lines[j]))) break;
          lines[j].chunks.forEach(c => {
            const ov = cols.find(k => (c.x + c.x2) / 2 >= k.left - 6 && (c.x + c.x2) / 2 <= k.right + 6);
            if (ov && j > h) { ov.label += ' ' + c.str; ov.left = Math.min(ov.left, c.x); ov.right = Math.max(ov.right, c.x2); }
            else if (j === h) cols.push({ label: c.str, left: c.x, right: c.x2 });
            else if (hdrKey(c.str)) cols.push({ label: c.str, left: c.x, right: c.x2 });
          });
          last = j;
        }
        cols.sort((a, b) => a.left - b.left);
        const used = new Set();
        cols.forEach(c => { const k = hdrKey(c.label) || ''; c.key = (k && !used.has(k)) ? k : ''; if (c.key) used.add(c.key); });
        for (let i = 0; i < cols.length; i++) {
          cols[i].lo = cols[i - 1] ? (cols[i - 1].right + cols[i].left) / 2 : -Infinity;
          cols[i].hi = cols[i + 1] ? (cols[i].right + cols[i + 1].left) / 2 : Infinity;
        }
        if (!canon) canon = cols.map(c => ({ label: c.label, key: c.key }));
        cols.forEach((c, i) => { const norm = (x) => x.toLowerCase().replace(/\s+/g, ''); const m = canon.findIndex(k => norm(k.label) === norm(c.label)); c.idx = m >= 0 ? m : Math.min(i, canon.length - 1); });
        geo = cols; start = last + 1;
      } else if (canon && pages._lastGeo) { geo = pages._lastGeo; }
      if (!geo) return;
      pages._lastGeo = geo;
      const colOf = (c) => {
        if (/^[\d.,\s]+(kg)?$/i.test(c.str)) {              // getallen zijn vaak rechts uitgelijnd: kies de kolom met de meeste overlap
          let best = null, bo = 0;
          geo.forEach(k => { const o = Math.min(c.x2, k.right + 4) - Math.max(c.x, k.left - 4); if (o > bo) { bo = o; best = k; } });
          if (best) return best;
        }
        return geo.find(k => c.x >= k.lo && c.x < k.hi) || null;
      };
      const nameIdx = Math.max(0, canon.findIndex(k => k.key === 'name'));
      const body = lines.slice(start);
      const nameLines = body.filter(L => L.chunks.some(c => { const col = colOf(c); return col && col.idx === nameIdx; }));
      const gaps = []; for (let i = 1; i < nameLines.length; i++) gaps.push(nameLines[i].y - nameLines[i - 1].y);
      gaps.sort((a, b) => a - b);
      const pitch = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 12;

      let prev = null, prevY = null;
      body.forEach(L => {
        const cells = canon.map(() => '');
        L.chunks.forEach(c => { const col = colOf(c); if (col) cells[col.idx] = (cells[col.idx] + ' ' + c.str).trim(); });
        if (!cells.some(Boolean)) return;
        const nm = cells[nameIdx] || '';
        if (/^(totaal|total|subtotaal|pagina|page)\b/i.test(nm) || /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(nm)) { prev = null; return; }
        if (hdrKey(nm) === 'name' && cells.filter(Boolean).length >= 3) return;
        const others = cells.some((t, i) => i !== nameIdx && t);
        const close = prev && prevY != null && (L.y - prevY) < pitch * 0.75;
        if (nm && (others || !close)) { prev = cells.slice(); rawRows.push(prev); }
        else if (prev && (close || !nm)) { cells.forEach((t, i) => { if (t) prev[i] = (prev[i] + ' ' + t).trim(); }); }
        prevY = L.y;
      });
    });
    delete pages._lastGeo;
    if (!canon) return null;
    return { columns: canon, rawRows };
  }

  /* Geen herkende kg-kolom (of enkel nullen)? Zoek de kolom die het meest op hoeveelheden lijkt. */
  function detectKgColumn(columns, rawRows, mapping) {
    const numCell = (t) => /^\s*\d{1,3}([.,\s]\d{3})*([.,]\d+)?\s*(kg)?\s*$/i.test(t) && !/^\d{1,2}(\.\d+){2,}$/.test(t.trim());
    const score = (i) => { let n = 0, pos = 0; rawRows.forEach(r => { const t = (r[i] || '').trim(); if (t && numCell(t)) { n++; if ((parseNL(t) || 0) > 0) pos++; } }); return { n, pos }; };
    const cur = mapping.indexOf('kg');
    if (cur >= 0 && score(cur).pos > 0) return -1;           // bestaande kg-kolom heeft echte waarden: niets doen
    let best = -1, bs = 0;
    columns.forEach((c, i) => {
      if (['name', 'vlarem', 'hzin', 'un', 'adr', 'vg', 'e1', 'e2'].includes(mapping[i])) return;
      const sc = score(i); const val = sc.pos / Math.max(1, rawRows.length);
      if (sc.pos > 0 && val > bs && val >= 0.05) { bs = val; best = i; }
    });
    if (best >= 0 && cur >= 0) mapping[cur] = '';
    return best;
  }

  /* Stap 2: ruwe rijen + kolomtoewijzing -> stoffen */
  function itemsFromRaw(columns, rawRows, mapping) {
    const notes = [];
    const items = [];
    rawRows.forEach(cells => {
      const c = {};
      cells.forEach((t, i) => { const k = mapping[i]; if (k && t) c[k] = ((c[k] || '') + ' ' + t).trim(); });
      // een hoeveelheid die per ongeluk in de H-zinnen-kolom is beland ("12.825 H226, H304"): terug naar kg
      if (!c.kg && c.hzin) {
        const m = c.hzin.match(/^(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)\s+(?=(?:H|EUH)\s?\d)/i);
        if (m) { c.kg = m[1]; c.hzin = c.hzin.slice(m[0].length); }
      }
      const all = cells.join(' ');
      let name = String(c.name || '').replace(STOCK_RE, ' ').replace(/\s{2,}/g, ' ').replace(/^[\s\-–,;:/]+|[\s\-–,;:/]+$/g, '').trim();
      if (!name || !/[A-Za-zÀ-ÿ]/.test(name)) return;
      if (JUNK_RE.test(name)) return;                       // sectiekoppen / uitleg-rijen zijn geen producten
      const it = emptyItem();
      it.name = name;
      it.extern = /customer\s*stock/i.test(all);
      const kg = parseNL(c.kg);
      it.kg = kg == null ? 0 : kg;
      const vl = (String(c.vlarem || '').match(/\d{1,2}(?:\.\d+)+/g) || []);
      it.vlarem = vl.length ? [...new Set(vl)].join(', ') : (/niet\s*gereglementeerd/i.test(c.vlarem || '') ? 'niet gereglementeerd' : String(c.vlarem || '').trim());
      it.allH = [...new Set(hCodes(c.hzin || ''))].join(', ');
      it.un = (String(c.un || '').match(/\d{4}/) || [''])[0];
      it.adr = String(c.adr || '').trim();
      it.vg = String(c.vg || '').trim();
      const lit = parseNL(c.liters); it.liters = lit == null ? null : lit;
      const xE = /x/i.test(c.e1 || '') ? 'E1' : (/x/i.test(c.e2 || '') ? 'E2' : '');
      applySuggest(it);                                    // categorieën (E/H/P/O) en GHS uit de H-zinnen
      if (!it.cat.E.length && xE) it.cat.E = [xE];
      if (!it.allH && xE) it.opm = 'Geen H-zinnen in PDF; E-categorie uit de X-kolom.';
      if (it.allH && xE && suggest(it.allH).E[0] !== xE) it.opm = 'Afwijking PDF: X in ' + xE + '-kolom, H-zinnen wijzen op ' + (suggest(it.allH).E[0] || 'geen E') + '. Controleer SDS.';
      it.src = 'pdf';
      items.push(it);
    });
    const withKg = items.filter(i => i.kg > 0).length;
    if (!mapping.includes('kg')) notes.push('Er is geen kolom als “Hoeveelheid (kg)” herkend: kies hieronder de juiste kolom en tik “Opnieuw toepassen”.');
    else if (items.length && withKg / items.length < 0.5) notes.push('Slechts ' + withKg + ' van ' + items.length + ' stoffen hebben een hoeveelheid: controleer of de juiste kolom als “Hoeveelheid (kg)” is gekozen.');
    return { items, notes };
  }

  /* noodoplossing wanneer er geen kolomkoppen herkend worden: naam + eerste getal */
  function parseSimple(pages) {
    const items = [];
    pages.forEach(p => buildLines(p).forEach(L => {
      const txt = L.chunks.map(c => c.str).join('  ');
      const m = txt.match(/^(.*?[A-Za-zÀ-ÿ][^\d]*?)\s{1,}(\d{1,3}(?:[.,\s]\d{3})*(?:[.,]\d+)?|\d+(?:[.,]\d+)?)(?:\s|$)/);
      if (!m) return;
      let name = m[1].replace(STOCK_RE, ' ').trim(); if (/^(totaal|total|pagina|datum)/i.test(name) || name.length < 2) return;
      const it = emptyItem(); it.name = name; it.kg = parseNL(m[2]) || 0; it.extern = /customer\s*stock/i.test(txt); it.src = 'pdf';
      const rest = txt.slice(m[0].length);
      it.allH = [...new Set(hCodes(rest))].join(', ');
      const vl = rest.match(/\d{1,2}(?:\.\d+)+/g); if (vl) it.vlarem = [...new Set(vl)].join(', ');
      applySuggest(it);
      items.push(it);
    }));
    return { items, notes: ['Kolomkoppen niet herkend: enkel productnaam en het eerste getal (kg) werden overgenomen. Controleer de lijst zorgvuldig.'] };
  }

  async function importFile(el) {
    const file = el.files && el.files[0]; el.value = '';
    if (!file) return;
    const busy = document.getElementById('svImportBusy'); if (busy) busy.textContent = ' PDF lezen…';
    try {
      await loadPdfJs();
      const pages = await extractPdf(file);
      let raw = parsePdfPages(pages), r = null, imp;
      if (raw && raw.rawRows.length) {
        const mapping = raw.columns.map(c => c.key);
        const autoKg = detectKgColumn(raw.columns, raw.rawRows, mapping);
        if (autoKg >= 0) mapping[autoKg] = 'kg';
        r = itemsFromRaw(raw.columns, raw.rawRows, mapping);
        imp = { fileName: file.name, columns: raw.columns, rawRows: raw.rawRows, mapping, notes: r.notes, mode: 'kolommen' };
      }
      if (!r || !r.items.length) {
        r = parseSimple(pages);
        imp = { fileName: file.name, columns: null, rawRows: null, mapping: null, notes: r.notes, mode: 'eenvoudig' };
      }
      if (!r.items.length) { ui.imp = null; refreshImport(); toast('Geen stoffen gevonden in deze PDF (is het een scan?)'); return; }
      imp.count = r.items.length;
      ui.imp = imp;
      const n = await applyImport(r.items, file.name);
      try { await QHSE_DB.setSetting('seveso2_import', { fileName: imp.fileName, columns: imp.columns, rawRows: imp.rawRows, mapping: imp.mapping, notes: imp.notes, mode: imp.mode, count: imp.count }); } catch (e) {}
      renderPage();
      toast(n.added + ' nieuw, ' + n.updated + ' bijgewerkt — ' + r.items.filter(i => i.kg > 0).length + ' met kg ✓ (opgeslagen)');
    } catch (err) {
      console.error(err);
      if (busy) busy.textContent = '';
      toast('PDF lezen mislukt — eenmalig internet nodig voor de PDF-lezer, of de PDF bevat geen tekst (scan)');
    }
  }

  /* Neemt de PDF-gegevens meteen over: PDF-stoffen worden bijgewerkt, controle (OK/NOK, gecorrigeerde kg) blijft bewaard, manuele stoffen blijven staan. */
  async function applyImport(newItems, fileName) {
    const key = (n) => String(n).trim().toLowerCase().replace(/\s+/g, ' ');
    const old = new Map(data.items.map(i => [key(i.name), i]));
    let added = 0, updated = 0;
    const kept = data.items.filter(i => i.src !== 'pdf');         // manueel toegevoegd: behouden
    const out = [];
    newItems.forEach(n => {
      const ex = old.get(key(n.name));
      if (ex) {
        ['kg', 'vlarem', 'allH', 'un', 'adr', 'vg', 'liters', 'extern'].forEach(k => { if (n[k] !== '' && n[k] != null) ex[k] = n[k]; });
        ['H', 'P', 'E', 'O'].forEach(r => n.cat[r].forEach(c => { if (!ex.cat[r].includes(c)) ex.cat[r].push(c); }));
        n.ghs.forEach(g => { if (!ex.ghs.includes(g)) ex.ghs.push(g); });
        if (n.opm && !ex.opm) ex.opm = n.opm;
        ex.src = ex.src || 'pdf';
        updated++; out.push(ex);
      } else { added++; out.push(n); }
    });
    const outKeys = new Set(out.map(i => key(i.name)));
    data.items = out.concat(kept.filter(i => !outKeys.has(key(i.name))));
    data.meta.source = fileName; data.meta.importedAt = new Date().toISOString();
    ui.open = null;
    await persist();
    return { added, updated };
  }

  async function reapplyMapping() {
    const imp = ui.imp; if (!imp || !imp.columns) return;
    const r = itemsFromRaw(imp.columns, imp.rawRows, imp.mapping);
    imp.notes = r.notes; imp.count = r.items.length;
    const n = await applyImport(r.items, imp.fileName);
    try { await QHSE_DB.setSetting('seveso2_import', imp); } catch (e) {}
    renderPage();
    toast(n.added + ' nieuw, ' + n.updated + ' bijgewerkt — ' + r.items.filter(i => i.kg > 0).length + ' met kg ✓');
  }

  /* =====================================================================
     EXPORT-MODEL
     ===================================================================== */
  function exportModel() {
    const items = sorted();
    const mode = data.meta.mode;
    const res = calc(data.items, mode);
    const rows = items.map((it, i) => {
      const rr = res.rows.get(it.id);
      const corr = (it.kgFound === null || it.kgFound === '' || it.kgFound === undefined) ? null : num(it.kgFound);
      return { nr: i + 1, it, rr, inv: num(it.kg), found: !!it.check, check: it.check || '', corr, used: rr.kg };
    });
    return { items, mode, res, rows };
  }
  const ps = (s) => String(s == null ? '' : s).replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/→/g, '->').replace(/Σ/g, 'Som').replace(/—/g, '-').replace(/·/g, '-').replace(/Δ/g, 'delta ');


  /* ---------------- PDF: dashboard-pagina (zelfde look als in de app) ---------------- */
  function drawDashboardPage(doc, res, W, H, M) {
    const meta = data.meta;
    const col = { red: [239, 142, 124], amber: [240, 170, 70], yellow: [214, 190, 80], green: [96, 190, 130] };
    const bg = { hoog: [49, 27, 26], laag: [52, 38, 22], opgelet: [48, 44, 22], niet: [22, 40, 32] }[res.overall];
    doc.setFillColor(17, 24, 32); doc.rect(0, 0, W, H, 'F');
    doc.setFillColor(...bg); doc.roundedRect(M, M, W - 2 * M, H - 2 * M - 10, 10, 10, 'F');
    let y = M + 24;
    doc.setFillColor(...col[{ hoog: 'red', laag: 'amber', opgelet: 'yellow', niet: 'green' }[res.overall]]);
    doc.circle(M + 28, y + 4, 14, 'F');
    doc.setTextColor(30); doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.text(res.overall === 'niet' ? 'v' : '!', M + 28, y + 10, { align: 'center' });
    doc.setTextColor(255); doc.setFontSize(17);
    doc.text(ps(overallTitle(res)), M + 54, y + 2);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(200, 205, 212);
    doc.text(doc.splitTextToSize(ps(overallSub(res)), W - 2 * M - 80), M + 54, y + 17);
    y += 38;

    // statusbalk over de volle breedte (groen -> rood)
    const mm = meterModel(res), r = mm.top ? mm.top.ratio : 0, SC = 1.2;
    const bx = M + 16, bw = W - 2 * M - 32, bh = 10;
    const stops = [[0, [96, 190, 130]], [0.5, [96, 190, 130]], [0.62, [214, 190, 80]], [0.75, [240, 170, 70]], [0.83, [239, 106, 90]], [1, [198, 40, 40]]];
    const N = 60;
    for (let i = 0; i < N; i++) {
      const t = (i + 0.5) / N; let c = stops[stops.length - 1][1];
      for (let k = 0; k < stops.length - 1; k++) if (t >= stops[k][0] && t <= stops[k + 1][0]) { const f = (t - stops[k][0]) / (stops[k + 1][0] - stops[k][0]); c = stops[k][1].map((v, j) => Math.round(v + (stops[k + 1][1][j] - v) * f)); break; }
      doc.setFillColor(...c); doc.rect(bx + bw * i / N, y, bw / N + 0.4, bh, 'F');
    }
    doc.setDrawColor(255, 255, 255); doc.setLineWidth(0.8);
    [0.9, 1].forEach(v => doc.line(bx + bw * v / SC, y - 2, bx + bw * v / SC, y + bh + 2));
    const mx = bx + bw * Math.min(r, SC) / SC;
    doc.setFillColor(255, 255, 255); doc.triangle(mx - 5, y - 8, mx + 5, y - 8, mx, y - 1, 'F');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(170, 178, 188);
    doc.text('0', bx, y + bh + 10); doc.text('90% - let op', bx + bw * 0.9 / SC, y + bh + 10, { align: 'center' }); doc.text('100% = ' + mm.basis, bx + bw / SC * 1 + 4, y + bh + 10);
    doc.setFontSize(8.5); doc.setTextColor(215, 220, 226);
    const mt = mm.top ? 'Meest kritisch: ' + keyName(mm.top.key) + ' - ' + tonTxt(mm.top.ton) + ' van ' + nf(mm.top.limitTon, mm.top.limitTon >= 100 ? 0 : 1) + ' ton ' + mm.basis + ' - ' + (mm.top.margin >= 0 ? 'marge ' + nf(mm.top.margin, 1) + ' ton' : nf(-mm.top.margin, 1) + ' ton BOVEN') : 'Nog geen hoeveelheden om te beoordelen.';
    doc.text(ps(mt), bx, y + bh + 24);
    y += bh + 38;
    doc.setFontSize(8.5); doc.setTextColor(170, 178, 188);
    doc.text(ps('Som q/QL / q/QH per rubriek (moet < 1):   ' + ['H', 'P', 'E'].map(rb => rb + ': ' + f3(res.sum[rb].l) + ' / ' + f3(res.sum[rb].h)).join('      ')), M + 16, y);
    y += 12;

    const tiles = dashTiles(res);
    const cols = 3, gap = 10, tw = (W - 2 * M - 32 - gap * (cols - 1)) / cols, th = 86;
    const perPage = cols * Math.max(1, Math.floor((H - y - M - 60) / (th + gap)));
    tiles.slice(0, perPage).forEach((t, i) => {
      const cx = M + 16 + (i % cols) * (tw + gap), cy = y + Math.floor(i / cols) * (th + gap);
      doc.setFillColor(27, 36, 46); doc.roundedRect(cx, cy, tw, th, 6, 6, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7.6); doc.setTextColor(150, 160, 172);
      doc.text(ps(t.title), cx + 8, cy + 12, { maxWidth: tw - 16 });
      doc.setFontSize(12.5); doc.setTextColor(255); doc.text(nf(t.kg) + ' kg', cx + 8, cy + 28);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(190, 198, 208); doc.text(ps(tonTxt(t.ton)), cx + 8, cy + 38);
      const tx = cx + 8, twd = tw - 16, by = cy + 46;
      const scale = Math.max(t.ton, t.qh || 0, t.limit || 0) * 1.06;
      if (scale && (t.kind === 'cat' || t.limit > 0)) {
        doc.setFillColor(28, 40, 52); doc.roundedRect(tx, by, twd, 6, 3, 3, 'F');
        if (t.ton > 0) { doc.setFillColor(...col[tileState(t)]); doc.roundedRect(tx, by, Math.max(2, twd * t.ton / scale), 6, 3, 3, 'F'); }
        const marks = [];
        if (t.kind === 'cat') { marks.push(['Lage drempel', t.ql, [255, 255, 255]]); marks.push(['Hoge drempel', t.qh, [255, 208, 200]]); }
        if (t.limit > 0) marks.push([limitLabel(t.key), t.limit, [120, 190, 255]]);
        marks.forEach(m => { const px = tx + Math.min(twd, twd * m[1] / scale); doc.setDrawColor(...m[2]); doc.setLineWidth(1); doc.line(px, by - 3, px, by + 9); });
        doc.setFontSize(6.4); doc.setTextColor(150, 160, 172);
        doc.text(ps(marks.map(m => m[0] + ' ' + nf(m[1], m[1] >= 100 ? 0 : 1) + ' t').join('  |  ')), tx, by + 18, { maxWidth: twd });
      }
      doc.setFontSize(7.2);
      if (t.limit > 0) {
        const mg = t.limit - t.ton; doc.setFont('helvetica', 'bold');
        if (mg >= 0) { doc.setTextColor(120, 210, 150); doc.text(ps('marge ' + nf(mg, 1) + ' ton onder ' + limitLabel(t.key).toLowerCase()), tx, by + 29); }
        else { doc.setTextColor(239, 142, 124); doc.text(ps('! ' + nf(-mg, 1) + ' ton BOVEN ' + limitLabel(t.key).toLowerCase()), tx, by + 29); }
      } else { doc.setFont('helvetica', 'normal'); doc.setTextColor(120, 130, 142); doc.text('geen limiet ingevuld', tx, by + 29); }
    });
    if (tiles.length > perPage) { doc.setFontSize(7.5); doc.setTextColor(170, 178, 188); doc.text(ps('... en ' + (tiles.length - perPage) + ' tegels meer (zie berekening en Excel)'), M + 16, H - M - 40); }
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(170, 178, 188);
    const note = 'Op basis van ' + (meta.source ? 'de voorraad uit de PDF "' + meta.source + '"' : 'de ingevoerde inventaris') + ' - ' + res.okCount + ' OK, ' + res.nokCount + ' NOK, ' + (data.items.length - res.foundCount) + ' nog niet gecontroleerd - basis: ' + MODES[meta.mode] + ' (' + nf(res.totalKg) + ' kg). Dit is niet noodzakelijk het vergunde maximum - voor de Seveso-bepaling telt dat maximum.';
    doc.text(doc.splitTextToSize(ps(note), W - 2 * M - 32), M + 16, H - M - 26);
    doc.setTextColor(0);
  }

  /* ---------------- PDF (A4 liggend) ---------------- */
  function makePdf() {
    if (!window.jspdf) { toast('PDF-bibliotheek niet geladen (eenmalig internet nodig)'); return; }
    if (!data.items.length) { toast('Geen stoffen om te exporteren'); return; }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    const M = 22;
    const { rows, res, mode } = exportModel();
    const meta = data.meta;
    const ver = (typeof APP_VERSION !== 'undefined' ? APP_VERSION : '');

    let y = M;
    if (typeof QHSE_LOGO !== 'undefined') {
      const lh = 26, lw = lh * (typeof QHSE_LOGO_ASPECT !== 'undefined' ? QHSE_LOGO_ASPECT : 2.5);
      try { doc.addImage(QHSE_LOGO, 'PNG', M, y - 4, lw, lh); } catch (e) {}
    }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12.5); doc.setTextColor(30);
    doc.text('Opslag gevaargoed - rondgang en Seveso-drempelberekening', M + 105, y + 12);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(90);
    doc.text(ps('Rondgang: ' + (meta.datum || today()) + (meta.door ? '  |  door: ' + meta.door : '') + '  |  basis: ' + MODES[mode]), W - M, y + 3, { align: 'right' });
    doc.text(ps(res.okCount + ' OK / ' + res.nokCount + ' NOK / ' + (rows.length - res.foundCount) + ' niet gecontroleerd  |  ' + nf(res.totalKg) + ' kg in berekening'), W - M, y + 12, { align: 'right' });
    doc.text(ps('App-versie ' + ver + (meta.source ? '  |  bron inventaris: ' + meta.source : '')), W - M, y + 21, { align: 'right' });
    y += 28;

    const colr = { hoog: [198, 40, 40], laag: [230, 120, 20], opgelet: [184, 150, 10], niet: [46, 125, 70] }[res.overall];
    doc.setFillColor(...colr); doc.rect(M, y, W - 2 * M, 14, 'F');
    doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5);
    const eL = res.sum.E.l, eH = res.sum.E.h;
    doc.text(ps(OVERALL_TXT[res.overall] + '   |   Som E1+E2: q/QL = ' + f3(eL) + ' (' + cmpTxt(eL) + ')  q/QH = ' + f3(eH) + ' (' + cmpTxt(eH) + ')'), M + 6, y + 10);
    y += 18;
    doc.setTextColor(30); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
    const sl = ['H', 'P', 'E'].map(r => r + ':  Som q/QL = ' + f3(res.sum[r].l) + ' (' + cmpTxt(res.sum[r].l) + ')   Som q/QH = ' + f3(res.sum[r].h) + ' (' + cmpTxt(res.sum[r].h) + ')').join('        ');
    doc.text(ps(sl), M, y + 7);
    y += 13;
    if (meta.opm) { doc.setFontSize(6.8); doc.setTextColor(80); doc.text(ps('Opmerking: ' + meta.opm), M, y + 6, { maxWidth: W - 2 * M }); y += 10; }
    y += 4;

    const head = ['Nr', 'UN / ADR / VG', 'Productnaam', 'Inventaris\n(kg)', 'Contr.', 'Gecorr.\n(kg)', 'Gebruikt\n(kg)', 'VLAREM-rubrieken', 'H-zinnen', 'GHS', 'Cat.\nH', 'Cat.\nP', 'Cat.\nE/O',
      'q/QL\nH', 'q/QL\nP', 'q/QL\nE', 'q/QH\nH', 'q/QH\nP', 'q/QH\nE'];
    const v3 = (o, k) => (o ? f3(o[k]) : '');
    const hasIcons = Object.keys(ghsIcons).length > 0;
    const maxGhs = Math.max(0, ...rows.map(r => r.it.ghs.filter(g => ghsIcons[g]).length));
    const body = rows.map(r => {
      const it = r.it, rr = r.rr;
      const eo = it.cat.E.concat(it.cat.O).join(', ');
      const unadr = [it.un, it.adr, it.vg].some(Boolean) ? [it.un || '-', it.adr || '-', it.vg || '-'].join(' / ') : '';
      return [String(r.nr), ps(unadr), ps(it.name) + (it.extern ? '      ' : ''), nf(r.inv), r.check, r.corr == null ? '' : nf(r.corr), nf(r.used), ps(it.vlarem), ps(it.allH),
        (hasIcons && it.ghs.some(g => ghsIcons[g])) ? ' '.repeat(Math.max(1, it.ghs.length * 3)) : it.ghs.map(g => g.replace('GHS', '')).join(','),
        it.cat.H.join(', '), it.cat.P.join(', '), eo,
        v3(rr.H, 'l'), v3(rr.P, 'l'), v3(rr.E, 'l'), v3(rr.H, 'h'), v3(rr.P, 'h'), v3(rr.E, 'h')];
    });
    const nData = body.length;
    body.push(['', '', 'TOTAAL / SOM', nf(res.invKg), String(res.foundCount), '', nf(res.totalKg), '', '', '', '', '', '',
      f3(res.sum.H.l), f3(res.sum.P.l), f3(res.sum.E.l), f3(res.sum.H.h), f3(res.sum.P.h), f3(res.sum.E.h)]);
    body.push(['', '', 'SOM E1 + E2 (milieugevaarlijk)', '', '', '', nf(res.grpTon['E1+E2'] * 1000), '', '', '', '', '', 'E1+E2',
      '', '', f3(res.sum.E.l) + ' ' + cmpTxt(res.sum.E.l), '', '', f3(res.sum.E.h) + ' ' + cmpTxt(res.sum.E.h)]);

    const availW = W - 2 * M, availH = H - y - M - 12;
    const measure = (f, pad) => {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(f);
      const widths = head.map((h, ci) => {
        let w = 0; body.forEach(r => { w = Math.max(w, doc.getTextWidth(String(r[ci]))); });
        doc.setFont('helvetica', 'bold');
        const hw = Math.max(...h.split('\n').map(x => doc.getTextWidth(x)));
        doc.setFont('helvetica', 'normal');
        return Math.max(w, hw) + 2 * pad + 1;
      });
      if (hasIcons && maxGhs) widths[9] = Math.max(widths[9], maxGhs * (f * 1.15 + 1.2) + 2 * pad + 2);   // ruimte voor pictogrammen
      return { widths, total: widths.reduce((a, b) => a + b, 0) };
    };
    let single = null, multi = null;
    for (let f = 6.6; f >= 4.4; f -= 0.2) {
      const pad = 1.0; const m = measure(f, pad);
      if (m.total > availW) continue;
      if (!multi) multi = { f, pad, widths: m.widths, total: m.total };
      const rowH = f * 1.15 + 2 * pad, headH = 2 * f * 1.15 + 2 * pad;
      if (headH + rowH * body.length <= availH) { single = { f, pad, widths: m.widths, total: m.total }; break; }
    }
    const pick = (single && single.f >= 5.0) ? single : (multi || { f: 5, pad: 1, widths: null, total: 0 });
    const stretch = pick.widths ? Math.min(1.35, availW / pick.total) : 1;
    const colStyles = {};
    head.forEach((h, i) => { colStyles[i] = { halign: ([0, 3, 4, 5, 6].includes(i) || i >= 13) ? 'right' : 'left' }; if (pick.widths) colStyles[i].cellWidth = pick.widths[i] * stretch; });
    colStyles[0].halign = 'center'; colStyles[4].halign = 'center';
    doc.autoTable({
      head: [head], body, startY: y, margin: { left: M, right: M, bottom: M + 8 },
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: pick.f, cellPadding: pick.pad, lineColor: [200, 204, 206], lineWidth: 0.3, overflow: pick.widths ? 'visible' : 'linebreak', textColor: 30 },
      headStyles: { fillColor: [35, 40, 44], textColor: 255, fontSize: pick.f, fontStyle: 'bold', halign: 'center' },
      columnStyles: colStyles,
      didDrawCell: (d) => {
        if (d.section !== 'body' || d.row.index >= rows.length) return;
        const r = rows[d.row.index], it = r.it;
        if (d.column.index === 2 && it.extern) {                       // oranje rondje = extern (customer stock)
          const rr = Math.min(2.6, d.cell.height / 2 - 0.4);
          doc.setFillColor(240, 140, 30); doc.circle(d.cell.x + d.cell.width - rr - 1.5, d.cell.y + d.cell.height / 2, rr, 'F');
        }
        if (d.column.index === 9 && hasIcons) {                        // GHS-pictogrammen
          const sz = Math.min(d.cell.height - 1.2, 9); let x = d.cell.x + 1;
          it.ghs.forEach(g => { if (ghsIcons[g]) { try { doc.addImage(ghsIcons[g], 'PNG', x, d.cell.y + (d.cell.height - sz) / 2, sz, sz); } catch (e) {} x += sz + 0.8; } });
        }
      },
      didParseCell: (d) => {
        if (d.section !== 'body') return;
        if (d.row.index === nData) { d.cell.styles.fontStyle = 'bold'; d.cell.styles.fillColor = [225, 228, 230]; return; }
        if (d.row.index === nData + 1) { d.cell.styles.fontStyle = 'bold'; d.cell.styles.fillColor = [214, 238, 222]; d.cell.styles.textColor = [20, 90, 50]; return; }
        const r = rows[d.row.index];
        if (r.check === 'OK') d.cell.styles.fillColor = [226, 244, 232];
        if (r.check === 'NOK') d.cell.styles.fillColor = [252, 228, 224];
        if (d.column.index === 4 && r.check) { d.cell.styles.fontStyle = 'bold'; d.cell.styles.textColor = r.check === 'OK' ? [30, 120, 60] : [198, 40, 40]; }
        if (d.column.index === 5 && r.corr != null && r.corr !== r.inv) { d.cell.styles.fontStyle = 'bold'; d.cell.styles.textColor = [198, 40, 40]; }
        if (d.column.index >= 13 && d.cell.raw) {
          const v = parseFloat(String(d.cell.raw).replace(/\./g, '').replace(',', '.'));
          if (v >= 1) { d.cell.styles.textColor = [198, 40, 40]; d.cell.styles.fontStyle = 'bold'; }
          else if (v >= 0.9) { d.cell.styles.textColor = [200, 120, 0]; d.cell.styles.fontStyle = 'bold'; }
        }
      }
    });

    /* (extern-symbool en GHS-pictogrammen worden in didDrawCell getekend) */

    /* --- dashboard-pagina --- */
    doc.addPage();
    drawDashboardPage(doc, res, W, H, M);
    const dashPage = doc.getNumberOfPages();

    /* --- berekening met formules --- */
    doc.addPage();
    let y2 = M;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(30);
    doc.text('Berekening Seveso-drempelwaarden (waarde moet < 1 blijven)', M, y2 + 10); y2 += 22;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.8); doc.setTextColor(60);
    const expl = 'Som q/Q = (ton stof 1 / drempel) + (ton stof 2 / drempel) + ... per rubriek H, P, E. Per stof geldt binnen een rubriek de laagste drempel van de gekozen categorieen. Waarde >= 1: drempel bereikt (QL = lage drempel, QH = hoge drempel). Bron: FOD WASO - Werkwijze voor het bepalen van de Sevesostatus. Hulpmiddel, geen juridische bepaling: laat de indeling bevestigen door de milieucoordinator/bevoegde overheid.';
    const el = doc.splitTextToSize(ps(expl), W - 2 * M); doc.text(el, M, y2 + 6); y2 += el.length * 9.5 + 8;
    ['H', 'P', 'E'].forEach(r => {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(30);
      doc.text('Rubriek ' + r + ' - ' + RUB_NAME[r], M, y2 + 8); y2 += 13;
      ['l', 'h'].forEach(k => {
        const p = formulaParts(res, r, k);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7.6); doc.setTextColor(50);
        const line = (k === 'l' ? 'Lage drempel ' : 'Hoge drempel ') + p.name + ' = ' + (p.empty ? 'geen stoffen' : p.terms + '  =  ' + p.values) + '  =  ' + f3(p.total) + '  (' + cmpTxt(p.total) + ')';
        const ls = doc.splitTextToSize(ps(line), W - 2 * M - 10);
        if (p.total >= 1) doc.setTextColor(198, 40, 40);
        doc.text(ls, M + 10, y2 + 6); y2 += ls.length * 9.2 + 2;
      });
      y2 += 4;
    });
    doc.autoTable({
      startY: y2 + 2, margin: { left: M, right: M },
      head: [['Cat.', 'Omschrijving', 'Ton', 'QL (ton)', 'Ton / QL', 'QH (ton)', 'Ton / QH']],
      body: res.cats.filter(c => c.ton > 0).map(c => [c.code, ps(c.label), nf(c.ton, 3), nf(c.ql), f3(c.vl), nf(c.qh), f3(c.vh)]),
      theme: 'grid', styles: { fontSize: 7.5, cellPadding: 2 }, headStyles: { fillColor: [35, 40, 44] },
      columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } },
      didParseCell: (d) => {
        if (d.section !== 'body' || ![4, 6].includes(d.column.index)) return;
        const v = parseFloat(String(d.cell.raw).replace(/\./g, '').replace(',', '.'));
        if (v >= 1) { d.cell.styles.textColor = [198, 40, 40]; d.cell.styles.fontStyle = 'bold'; } else if (v >= 0.9) d.cell.styles.textColor = [200, 120, 0];
      }
    });
    const vlRows = res.vlarem.filter(v => v.kg > 0);
    if (vlRows.length) {
      doc.autoTable({
        startY: doc.lastAutoTable.finalY + 14, margin: { left: M, right: M }, tableWidth: 300,
        head: [['VLAREM-rubriek', 'kg', 'ton', '# stoffen']],
        body: vlRows.map(v => [v.code, nf(v.kg), nf(v.kg / 1000, 3), String(v.n)]),
        theme: 'grid', styles: { fontSize: 7.5, cellPadding: 2 }, headStyles: { fillColor: [35, 40, 44] },
        columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } }
      });
    }

    const n = doc.getNumberOfPages();
    for (let p = 1; p <= n; p++) {
      if (p === dashPage) continue;
      doc.setPage(p); doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(120);
      doc.text(ps('Scandinavian Oil Services - Opslag gevaargoed - gegenereerd ' + today() + ' - versie ' + ver), M, H - 12);
      doc.text('Pagina ' + p + ' / ' + n, W - M, H - 12, { align: 'right' });
    }
    doc.save(today() + ' Seveso_Rondgang_Opslag_gevaargoed.pdf');
  }

  /* ---------------- Excel (ExcelJS, met formules) ---------------- */
  function loadExcelJS() {
    if (window.ExcelJS) return Promise.resolve();
    return loadScript('https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js');
  }
  const colL = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

  async function makeXlsx() {
    if (!data.items.length) { toast('Geen stoffen om te exporteren'); return; }
    try { toast('Excel maken…'); await loadExcelJS(); }
    catch (e) { toast('Excel-export vraagt eenmalig internet (ExcelJS kon niet geladen worden)'); return; }
    const wb = buildWorkbook(new ExcelJS.Workbook());
    const buf = await wb.xlsx.writeBuffer();
    downloadBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), today() + ' Seveso_Rondgang_Opslag_gevaargoed.xlsx');
    toast('Excel gedownload ✓');
  }

  function buildWorkbook(wb) {
    const { rows, res, mode } = exportModel();
    const meta = data.meta;
    wb.creator = 'Scandinavian Oil Services'; wb.created = new Date();
    const ov = wb.addWorksheet('Overzicht');
    const iv = wb.addWorksheet('Inventaris', { views: [{ state: 'frozen', xSplit: 1, ySplit: 4 }] });
    const ex = wb.addWorksheet('Uitleg');

    const DARK = 'FF23282C', YEL = 'FFFFF8D6', BLUE = 'FFE3EEF9', GREY = 'FFEEF0F0', WHITE = 'FFFFFFFF';
    const fill = (c) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: c } });
    const bd = { top: { style: 'thin', color: { argb: 'FFC8CCCE' } }, bottom: { style: 'thin', color: { argb: 'FFC8CCCE' } }, left: { style: 'thin', color: { argb: 'FFC8CCCE' } }, right: { style: 'thin', color: { argb: 'FFC8CCCE' } } };
    const put = (ws, r, c, v, o = {}) => {
      const cell = ws.getCell(r, c); cell.value = v; cell.border = bd;
      if (o.fill) cell.fill = fill(o.fill); if (o.fmt) cell.numFmt = o.fmt; if (o.bold) cell.font = { bold: true };
      if (o.align) cell.alignment = o.align; return cell;
    };
    const head = (ws, r, c, v) => { const cell = ws.getCell(r, c); cell.value = v; cell.font = { bold: true, color: { argb: WHITE } }; cell.fill = fill(DARK); cell.border = bd; cell.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' }; };

    /* ===== Inventaris: kolommen ===== */
    const IC = {};
    const invCols = [
      ['name', 'Productnaam', 28], ['extern', 'Extern\n(X)', 8], ['kg', 'Inventaris (kg)', 13], ['found', 'Controle\n(OK / NOK)', 11], ['kgf', 'Gecorrigeerd\n(kg)', 14], ['diff', 'Verschil (kg)', 11],
      ['used', 'Gebruikte kg\n(berekening)', 13], ['ton', 'Ton', 10], ['vl', 'VLAREM-rubrieken', 28], ['un', 'UN', 8], ['adr', 'ADR-klasse', 9], ['vg', 'Verpakkings-\ngroep', 11], ['lit', 'Liters', 9],
      ['allH', 'Alle H-zinnen', 34], ...GHS.map((g, i) => ['g' + (i + 1), g[0], 7]), ['ghsT', 'GHS-symbolen', 22],
      ['cH', 'Cat. H', 10], ['cP', 'Cat. P', 12], ['cE', 'Cat. E', 9], ['cO', 'Cat. O', 9],
      ['uH', 'Gebruikte\ncat. H', 11], ['uP', 'Gebruikte\ncat. P', 11], ['uE', 'Gebruikte\ncat. E', 11],
      ['qlH', 'q/QL\nrubriek H', 10], ['qlP', 'q/QL\nrubriek P', 10], ['qlE', 'q/QL\nrubriek E', 10],
      ['qhH', 'q/QH\nrubriek H', 10], ['qhP', 'q/QH\nrubriek P', 10], ['qhE', 'q/QH\nrubriek E', 10],
      ['sds', 'SDS-referentie', 28], ['opm', 'Opmerking / afwijking', 40]
    ];
    invCols.forEach((c, i) => { IC[c[0]] = i + 1; iv.getColumn(i + 1).width = c[2]; });
    const HR = 4, R1 = 5, R2 = HR + rows.length;
    const L = (k) => colL(IC[k]);
    const irng = (k) => `Inventaris!$${L(k)}$${R1}:$${L(k)}$${R2}`;

    /* ===== Overzicht ===== */
    [12, 12, 14, 16, 16, 12, 12, 14, 12, 12, 62].forEach((w, i) => ov.getColumn(i + 1).width = w);
    ov.getCell(1, 1).value = 'Opslag gevaargoed — rondgang en Seveso-drempelberekening'; ov.getCell(1, 1).font = { bold: true, size: 14 };
    ov.getCell(2, 1).value = `Rondgang ${meta.datum || ''}${meta.door ? ' · door ' + meta.door : ''} · gegenereerd ${today()} · app-versie ${typeof APP_VERSION !== 'undefined' ? APP_VERSION : ''}${meta.source ? ' · bron inventaris: ' + meta.source : ''}`;
    ov.getCell(2, 1).font = { italic: true, size: 9 };
    put(ov, 3, 1, 'Berekenen met:', { bold: true });
    ov.mergeCells(3, 2, 3, 3);
    const basisCell = put(ov, 3, 2, MODES[mode], { fill: YEL, bold: true });
    basisCell.dataValidation = { type: 'list', allowBlank: false, formulae: ['"' + MODES.alle + ',' + MODES.gevonden + '"'] };
    ov.getCell(3, 4).value = '← kies hier de basis (Volledige inventaris / Enkel aangetroffen); alles herberekent automatisch.';
    ov.getCell(3, 4).font = { italic: true, size: 9 };
    const BASIS = 'Overzicht!$B$3';

    const SUMH = 6, CATH = 13;
    const cStart = CATH + 1;
    const customs = rows.filter(r => r.it.customRubric && num(r.it.customQL) > 0 && num(r.it.customQH) > 0);
    const cEnd = cStart + CATS.length - 1 + customs.length;
    const rubRange = `$B$${cStart}:$B$${cEnd}`;

    ov.getCell(SUMH - 1, 1).value = 'SOMMATIEREGEL PER RUBRIEK (waarde moet < 1 blijven)'; ov.getCell(SUMH - 1, 1).font = { bold: true };
    ['Rubriek', 'Som q/QL\n(lage drempel)', 'Som q/QH\n(hoge drempel)', 'Status lage drempel', 'Status hoge drempel'].forEach((h, i) => head(ov, SUMH, i + 1, h));
    ov.getRow(SUMH).height = 30;
    const sumRow = {};
    const stTxt = (v) => v >= 1 ? 'BEREIKT (>= 1)' : (v >= 0.9 ? 'OPGELET (>= 0,9)' : 'Onder (< 1)');
    ['H', 'P', 'E'].forEach((r, i) => {
      const row = SUMH + 1 + i; sumRow[r] = row;
      put(ov, row, 1, r === 'E' ? 'E (E1+E2)' : r, { bold: true, align: { horizontal: 'center' } });
      put(ov, row, 2, { formula: `SUMIF(${rubRange},"${r}",$I$${cStart}:$I$${cEnd})`, result: res.sum[r].l }, { fmt: '0.000' });
      put(ov, row, 3, { formula: `SUMIF(${rubRange},"${r}",$J$${cStart}:$J$${cEnd})`, result: res.sum[r].h }, { fmt: '0.000' });
      put(ov, row, 4, { formula: `IF(B${row}>=1,"BEREIKT (>= 1)",IF(B${row}>=0.9,"OPGELET (>= 0,9)","Onder (< 1)"))`, result: stTxt(res.sum[r].l) });
      put(ov, row, 5, { formula: `IF(C${row}>=1,"BEREIKT (>= 1)",IF(C${row}>=0.9,"OPGELET (>= 0,9)","Onder (< 1)"))`, result: stTxt(res.sum[r].h) });
    });
    put(ov, SUMH + 4, 1, 'Totaal kg', { bold: true });
    put(ov, SUMH + 4, 2, { formula: `SUM(${irng('used')})`, result: res.totalKg }, { fmt: '#,##0' });

    ov.mergeCells(SUMH, 7, SUMH + 1, 11);
    const oc = ov.getCell(SUMH, 7);
    oc.value = { formula: `IF(OR(MAX($G$${cStart}:$G$${cEnd})>=1,C${sumRow.H}>=1,C${sumRow.P}>=1,C${sumRow.E}>=1),"HOGEDREMPELINRICHTING",IF(OR(MAX($F$${cStart}:$F$${cEnd})>=1,B${sumRow.H}>=1,B${sumRow.P}>=1,B${sumRow.E}>=1),"LAGEDREMPELINRICHTING","Niet onderworpen (onder de lage drempel)"))`,
      result: res.overall === 'hoog' ? 'HOGEDREMPELINRICHTING' : (res.overall === 'laag' ? 'LAGEDREMPELINRICHTING' : 'Niet onderworpen (onder de lage drempel)') };
    oc.font = { bold: true, size: 13, color: { argb: WHITE } };
    oc.fill = fill({ hoog: 'FFC62828', laag: 'FFE67814', opgelet: 'FF2E7D46', niet: 'FF2E7D46' }[res.overall]);
    oc.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };

    ov.getCell(CATH - 1, 1).value = 'BEREKENING PER CATEGORIE'; ov.getCell(CATH - 1, 1).font = { bold: true };
    ['Cat.', 'Rubriek', 'Ton\n(alle stoffen in cat.)', 'QL (ton)', 'QH (ton)', 'Ton / QL\n(categorie apart)', 'Ton / QH\n(categorie apart)', 'Ton gebruikt\nin sommatie', 'Term lage\n(ton / QL)', 'Term hoge\n(ton / QH)', 'Omschrijving'].forEach((h, i) => head(ov, CATH, i + 1, h));
    ov.getRow(CATH).height = 42;
    const catCol = { H: 'cH', P: 'cP', E: 'cE', O: 'cO' };
    const usedCol = { H: 'uH', P: 'uP', E: 'uE' };
    const groupTon = (r, code) => { const g = res.groups[r] && res.groups[r].get(code); return g ? g.ton : 0; };
    CATS.forEach((c, i) => {
      const row = cStart + i; const rc = res.cats[i];
      put(ov, row, 1, c.code, { bold: true }); put(ov, row, 2, c.r, { align: { horizontal: 'center' } });
      put(ov, row, 3, { formula: `SUMPRODUCT(--ISNUMBER(SEARCH(A${row},${irng(catCol[c.r])})),${irng('ton')})`, result: rc.ton }, { fmt: '#,##0.000' });
      put(ov, row, 4, c.ql, { fmt: '#,##0' }); put(ov, row, 5, c.qh, { fmt: '#,##0' });
      put(ov, row, 6, { formula: `C${row}/D${row}`, result: rc.vl }, { fmt: '0.000' });
      put(ov, row, 7, { formula: `C${row}/E${row}`, result: rc.vh }, { fmt: '0.000' });
      if (c.r === 'O') { put(ov, row, 8, null); put(ov, row, 9, null); put(ov, row, 10, null); }
      else {
        const gt = groupTon(c.r, c.code);
        put(ov, row, 8, { formula: `SUMIF(${irng(usedCol[c.r])},A${row},${irng('ton')})`, result: gt }, { fmt: '#,##0.000' });
        put(ov, row, 9, { formula: `H${row}/D${row}`, result: gt / c.ql }, { fmt: '0.000' });
        put(ov, row, 10, { formula: `H${row}/E${row}`, result: gt / c.qh }, { fmt: '0.000' });
      }
      put(ov, row, 11, c.label);
    });
    customs.forEach((cr, i) => {
      const row = cStart + CATS.length + i; const it = cr.it;
      const iRow = R1 + rows.indexOf(cr);
      const ql = num(it.customQL), qh = num(it.customQH);
      put(ov, row, 1, 'eigen', { bold: true }); put(ov, row, 2, it.customRubric, { align: { horizontal: 'center' } });
      put(ov, row, 3, null); put(ov, row, 4, ql, { fmt: '#,##0.###' }); put(ov, row, 5, qh, { fmt: '#,##0.###' }); put(ov, row, 6, null); put(ov, row, 7, null);
      put(ov, row, 8, { formula: `Inventaris!$${L('ton')}$${iRow}`, result: cr.rr.ton }, { fmt: '#,##0.000' });
      put(ov, row, 9, { formula: `H${row}/D${row}`, result: cr.rr.ton / ql }, { fmt: '0.000' });
      put(ov, row, 10, { formula: `H${row}/E${row}`, result: cr.rr.ton / qh }, { fmt: '0.000' });
      put(ov, row, 11, (it.name || 'benoemde stof') + ' (eigen drempel)');
    });

    let fr = cEnd + 3;
    ov.getCell(fr - 1, 1).value = 'UITGESCHREVEN FORMULE (momentopname bij export; de cijfers hierboven rekenen live mee)'; ov.getCell(fr - 1, 1).font = { bold: true };
    ['H', 'P', 'E'].forEach(r => ['l', 'h'].forEach(k => {
      const p = formulaParts(res, r, k);
      ov.mergeCells(fr, 1, fr, 11);
      const cell = ov.getCell(fr, 1);
      cell.value = `Rubriek ${r} · ${k === 'l' ? 'lage' : 'hoge'} drempel · ${p.name} = ${p.empty ? 'geen stoffen' : p.terms + '  =  ' + p.values}  =  ${f3(p.total)}  (${cmpTxt(p.total)})`;
      cell.alignment = { wrapText: true, vertical: 'top' }; ov.getRow(fr).height = p.empty ? 16 : 30;
      if (p.total >= 1) cell.font = { color: { argb: 'FFC62828' }, bold: true };
      fr++;
    }));

    fr += 2;
    ov.getCell(fr - 1, 1).value = 'TOTAAL PER VLAREM-RUBRIEK (17.x) — een stof met meerdere rubrieken telt in elke rubriek mee'; ov.getCell(fr - 1, 1).font = { bold: true };
    ['VLAREM-rubriek', 'kg', 'ton', '# stoffen'].forEach((h, i) => head(ov, fr, i + 1, h));
    fr++;
    const vlRow = {};
    res.vlarem.forEach(v => {
      vlRow[v.code] = fr;
      put(ov, fr, 1, v.code, { bold: true });
      const m = `ISNUMBER(SEARCH(", "&A${fr}&",",", "&${irng('vl')}&","))`;
      put(ov, fr, 2, { formula: `SUMPRODUCT(--${m},${irng('used')})`, result: v.kg }, { fmt: '#,##0' });
      put(ov, fr, 3, { formula: `B${fr}/1000`, result: v.kg / 1000 }, { fmt: '#,##0.000' });
      put(ov, fr, 4, { formula: `SUMPRODUCT(--${m},--(${irng('used')}>0))`, result: v.n });
      fr++;
    });


    /* ----- limieten / vergunning ----- */
    const limKeys = Object.keys(data.meta.limits || {}).filter(k => limitKg(k) > 0);
    if (limKeys.length) {
      fr += 2;
      ov.getCell(fr - 1, 1).value = 'OPSLAG T.O.V. LIMIETEN EN VERGUNNING — limiet (kg) aanpasbaar'; ov.getCell(fr - 1, 1).font = { bold: true };
      ['Code', 'Huidig (ton)', 'Limiet (kg)', 'Limiet (ton)', 'Marge (ton)', 'Status', 'Soort'].forEach((h, i) => head(ov, fr, i + 1, h));
      fr++;
      const tonRef = (k) => {
        const t = keyType(k);
        if (t === 'cat') return `C${cStart + CATS.findIndex(c => c.code === k)}`;
        if (t === 'vl') return vlRow[k] ? `C${vlRow[k]}` : '0';
        if (k === 'E1+E2') return `C${cStart + CATS.findIndex(c => c.code === 'E1')}+C${cStart + CATS.findIndex(c => c.code === 'E2')}`;
        return `SUMPRODUCT(--(${irng(k === 'H' ? 'cH' : 'cP')}<>""),${irng('ton')})`;
      };
      limKeys.sort((a, b) => ({ grp: 0, cat: 1, vl: 2 }[keyType(a)] - { grp: 0, cat: 1, vl: 2 }[keyType(b)]) || a.localeCompare(b, 'nl', { numeric: true })).forEach(k => {
        const cur = currentTon(res, k), lk = limitKg(k), lt = lk / 1000;
        put(ov, fr, 1, k, { bold: true });
        put(ov, fr, 2, { formula: tonRef(k), result: cur }, { fmt: '#,##0.000' });
        put(ov, fr, 3, lk, { fill: YEL, fmt: '#,##0' });
        put(ov, fr, 4, { formula: `C${fr}/1000`, result: lt }, { fmt: '#,##0.###' });
        put(ov, fr, 5, { formula: `D${fr}-B${fr}`, result: lt - cur }, { fmt: '#,##0.000' });
        put(ov, fr, 6, { formula: `IF(B${fr}>=D${fr},"BOVEN limiet",IF(B${fr}>=0.9*D${fr},"LET OP (>= 90%)","OK"))`, result: cur >= lt ? 'BOVEN limiet' : (cur >= 0.9 * lt ? 'LET OP (>= 90%)' : 'OK') });
        put(ov, fr, 7, limitLabel(k));
        fr++;
      });
    }

    /* ===== Inventaris: inhoud ===== */
    iv.getCell(1, 1).value = 'Inventaris en controle — gele cellen aanpasbaar (kg, controle = OK of NOK, gecorrigeerde kg, extern = X, categorieën als tekst bv. "P5c, H3", H-zinnen, GHS = X)';
    iv.getCell(1, 1).font = { bold: true };
    iv.getCell(2, 1).value = 'Gebruikte categorie = de categorie met de laagste drempel binnen de rubriek (formule). Verander je een categorie-tekst, dan herberekent alles automatisch.';
    iv.getCell(2, 1).font = { italic: true, size: 9 };
    invCols.forEach((c, i) => head(iv, HR, i + 1, c[1]));
    iv.getRow(HR).height = 42;

    const ordered = (r) => CATS.filter(c => c.r === r).sort((a, b) => a.ql - b.ql || a.qh - b.qh);
    const usedFormula = (r, rowN) => {
      const col = `$${L(catCol[r])}${rowN}`;
      let f = '""';
      ordered(r).reverse().forEach(c => { f = `IF(ISNUMBER(SEARCH("${c.code}",${col})),"${c.code}",${f})`; });
      return f;
    };
    const catRange = `Overzicht!$A$${cStart}:$A$${cStart + CATS.length - 1}`;
    const lookup = (colLetter, codeCell) => `INDEX(Overzicht!$${colLetter}$${cStart}:$${colLetter}$${cStart + CATS.length - 1},MATCH(${codeCell},${catRange},0))`;

    rows.forEach((rw, idx) => {
      const r = R1 + idx; const it = rw.it; const rr = rw.rr;
      const set = (k, v, o) => put(iv, r, IC[k], v, o);
      set('name', it.name, { fill: YEL });
      set('extern', it.extern ? 'X' : null, { fill: YEL, align: { horizontal: 'center' } });
      set('kg', rw.inv, { fill: YEL, fmt: '#,##0' });
      set('found', rw.check || null, { fill: YEL, align: { horizontal: 'center' } });
      set('kgf', rw.corr, { fill: YEL, fmt: '#,##0' });
      set('diff', { formula: `IF(AND(${L('found')}${r}<>"",${L('kgf')}${r}<>""),${L('kgf')}${r}-${L('kg')}${r},"")`, result: (rw.check && rw.corr != null) ? rw.corr - rw.inv : '' }, { fmt: '#,##0' });
      set('used', { formula: `IF(${BASIS}="${MODES.gevonden}",IF(${L('found')}${r}<>"",IF(${L('kgf')}${r}<>"",${L('kgf')}${r},${L('kg')}${r}),0),IF(${L('kgf')}${r}<>"",${L('kgf')}${r},${L('kg')}${r}))`, result: rw.used }, { fmt: '#,##0' });
      set('ton', { formula: `${L('used')}${r}/1000`, result: rr.ton }, { fmt: '#,##0.000' });
      set('vl', vlaremTokens(it.vlarem).length ? vlaremTokens(it.vlarem).join(', ') : it.vlarem, { fill: YEL });
      set('un', it.un, { fill: BLUE }); set('adr', it.adr, { fill: BLUE }); set('vg', it.vg, { fill: BLUE });
      set('lit', it.liters == null ? null : it.liters, { fill: BLUE, fmt: '#,##0' });
      set('allH', it.allH, { fill: BLUE });
      GHS.forEach((g, gi) => set('g' + (gi + 1), it.ghs.includes(g[0]) ? 'X' : null, { fill: YEL, align: { horizontal: 'center' } }));
      const parts = GHS.map((g, gi) => `IF(${L('g' + (gi + 1))}${r}="X","${g[0]}, ","")`).join('&');
      set('ghsT', { formula: `IF(LEN(${parts})=0,"",LEFT(${parts},LEN(${parts})-2))`, result: it.ghs.join(', ') });
      set('cH', it.cat.H.join(', '), { fill: YEL }); set('cP', it.cat.P.join(', '), { fill: YEL }); set('cE', it.cat.E.join(', '), { fill: YEL }); set('cO', it.cat.O.join(', '), { fill: YEL });
      ['H', 'P', 'E'].forEach(rub => {
        const c = rr[rub];
        const customHere = it.customRubric === rub && num(it.customQL) > 0 && num(it.customQH) > 0;
        const uCell = `${L(usedCol[rub])}${r}`;
        if (customHere) {
          set(usedCol[rub], 'eigen');
          set('ql' + rub, { formula: `${L('ton')}${r}/${num(it.customQL)}`, result: c.l }, { fmt: '0.000' });
          set('qh' + rub, { formula: `${L('ton')}${r}/${num(it.customQH)}`, result: c.h }, { fmt: '0.000' });
        } else {
          set(usedCol[rub], { formula: usedFormula(rub, r), result: c ? c.code : '' });
          set('ql' + rub, { formula: `IF(${uCell}="","",${L('ton')}${r}/${lookup('D', uCell)})`, result: c ? c.l : '' }, { fmt: '0.000' });
          set('qh' + rub, { formula: `IF(${uCell}="","",${L('ton')}${r}/${lookup('E', uCell)})`, result: c ? c.h : '' }, { fmt: '0.000' });
        }
      });
      set('sds', it.sds, { fill: YEL }); set('opm', it.opm, { fill: BLUE });
    });
    const TR = R2 + 1;
    put(iv, TR, 1, 'TOTAAL', { bold: true });
    put(iv, TR, IC.kg, { formula: `SUM(${L('kg')}${R1}:${L('kg')}${R2})`, result: res.invKg }, { fmt: '#,##0', bold: true });
    put(iv, TR, IC.found, { formula: `COUNTIF(${L('found')}${R1}:${L('found')}${R2},"OK")+COUNTIF(${L('found')}${R1}:${L('found')}${R2},"NOK")`, result: res.foundCount }, { bold: true, align: { horizontal: 'center' } });
    put(iv, TR, IC.used, { formula: `SUM(${L('used')}${R1}:${L('used')}${R2})`, result: res.totalKg }, { fmt: '#,##0', bold: true });
    put(iv, TR, IC.ton, { formula: `SUM(${L('ton')}${R1}:${L('ton')}${R2})`, result: res.totalKg / 1000 }, { fmt: '#,##0.000', bold: true });
    ['H', 'P', 'E'].forEach(rub => ['ql', 'qh'].forEach(p => {
      const k = p + rub; const kind = p === 'ql' ? 'l' : 'h';
      put(iv, TR, IC[k], { formula: `SUM(${L(k)}${R1}:${L(k)}${R2})`, result: res.sum[rub][kind] }, { fmt: '0.000', bold: true });
    }));
    for (let k = 1; k <= invCols.length; k++) { const c = iv.getCell(TR, k); c.fill = fill(GREY); c.border = bd; }
    // aparte rij: som van E1 + E2 (alle stoffen met een E-categorie)
    const T2 = TR + 1;
    put(iv, T2, 1, 'SOM E1 + E2 (milieugevaarlijk)', { bold: true });
    put(iv, T2, IC.used, { formula: `SUMPRODUCT(--(${L('cE')}${R1}:${L('cE')}${R2}<>""),${L('used')}${R1}:${L('used')}${R2})`, result: res.grpTon['E1+E2'] * 1000 }, { fmt: '#,##0', bold: true });
    put(iv, T2, IC.ton, { formula: `${L('used')}${T2}/1000`, result: res.grpTon['E1+E2'] }, { fmt: '#,##0.000', bold: true });
    put(iv, T2, IC.qlE, { formula: `${L('qlE')}${TR}`, result: res.sum.E.l }, { fmt: '0.000', bold: true });
    put(iv, T2, IC.qhE, { formula: `${L('qhE')}${TR}`, result: res.sum.E.h }, { fmt: '0.000', bold: true });
    for (let k = 1; k <= invCols.length; k++) { const c = iv.getCell(T2, k); c.fill = fill('FFD6EEDE'); c.border = bd; }
    iv.autoFilter = { from: { row: HR, column: 1 }, to: { row: R2, column: invCols.length } };

    const addCF = (ws, ref) => ws.addConditionalFormatting({ ref, rules: [
      { type: 'cellIs', operator: 'greaterThanOrEqual', formulae: [1], style: { font: { color: { argb: 'FFC62828' }, bold: true } } },
      { type: 'cellIs', operator: 'between', formulae: [0.9, 0.99999], style: { font: { color: { argb: 'FFE67814' }, bold: true } } }] });
    addCF(ov, `B${SUMH + 1}:C${SUMH + 3}`); addCF(ov, `F${cStart}:J${cEnd}`);
    addCF(iv, `${L('qlH')}${R1}:${L('qhE')}${TR}`);

    /* ===== Uitleg ===== */
    ex.getColumn(1).width = 26; ex.getColumn(2).width = 110;
    const lines = [
      ['Sommatieregel', 'Per rubriek (H gezondheid, P fysisch, E milieu) apart: Som q/QL = q1/QL1 + q2/QL2 + …  en  Som q/QH = q1/QH1 + q2/QH2 + …  (q = hoeveelheid in ton, Q = drempel van de categorie). De uitkomst is een waarde: < 1 = onder de drempel, ≥ 1 = drempel bereikt.'],
      ['Meerdere categorieën', 'Behoort een stof binnen eenzelfde rubriek tot meerdere categorieën, dan geldt de laagste drempelwaarde van die rubriek (kolom "Gebruikte cat.").'],
      ['Uitkomst', 'Som q/QH ≥ 1 → hogedrempelinrichting · Som q/QL ≥ 1 → lagedrempelinrichting · anders niet onderworpen. Daarnaast wordt elke categorie ook apart getoetst (Ton / QL en Ton / QH).'],
      ['Controle', 'OK = de PDF komt overeen met de fysieke vaststelling; NOK = afwijking (vul de juiste kg in bij "Gecorrigeerd"). Basis "Volledige inventaris" telt alle stoffen mee (met correcties); "Enkel gecontroleerde stoffen" enkel stoffen met OK of NOK.'],
      ['Kleurcode', 'Zwart/groen < 0,9 · oranje 0,9 tot < 1 · rood ≥ 1.'],
      ['Bron', 'FOD WASO — Werkwijze voor het bepalen van de Sevesostatus van een onderneming (werk.belgie.be).'],
      ['Let op', 'Hulpmiddel, geen juridische Seveso-bepaling. Reken met de maximaal vergunde hoeveelheden. Laat de definitieve indeling bevestigen door de milieucoördinator / bevoegde overheid.'],
      ['', ''], ['Legenda categorieën', 'Code — omschrijving — QL / QH (ton)']
    ];
    lines.forEach((l, i) => { ex.getCell(i + 1, 1).value = l[0]; ex.getCell(i + 1, 1).font = { bold: true }; ex.getCell(i + 1, 2).value = l[1]; ex.getCell(i + 1, 2).alignment = { wrapText: true, vertical: 'top' }; });
    CATS.forEach((c, i) => { ex.getCell(lines.length + 1 + i, 1).value = c.code; ex.getCell(lines.length + 1 + i, 2).value = `${c.label} — ${nf(c.ql)} / ${nf(c.qh)} ton`; });
    return wb;
  }

  return { open, renderPage, onClick, onField, load, _parsePdfPages: parsePdfPages, _parseSimple: parseSimple, _buildWorkbook: buildWorkbook, _calc: calc, _setData: (d) => { data = d; }, _ui: ui };
})();
