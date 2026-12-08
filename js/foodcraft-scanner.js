/* FoodCraft Visual Food, Barcode & Grocery Receipt Intake Studio:
   Tab 1: Snap Photo (Fridge / Counter / Plated Meal) -> Local Ollama/llama.cpp Vision + Offline Tap-to-Tag + Live USDA Calories
   Tab 2: Phone Camera UPC Barcode Scanner (BarcodeDetector API + Local Personal UPC Cache)
   Tab 3: Grocery Receipt Parser (Store Abbreviations -> Clean Pantry Items + Expiry + MoneyCraft Total)
   100% local / home-LAN only, zero cloud APIs. */
(function () {
  'use strict';

  const OLLAMA_KEY = 'foodcraft-vision-cfg-v1';
  const UPC_KEY = 'foodcraft-upc-cache-v1';
  const A = () => window.FoodCraftApp;
  const mk = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const btn = (text, cls, on, title) => {
    const b = mk('button', 'fca-btn' + (cls ? ' ' + cls : ''), text);
    b.type = 'button';
    if (title) b.title = title;
    b.onclick = on;
    return b;
  };

  if (document.head && !document.getElementById('fcsc-css')) {
    const st = mk('style');
    st.id = 'fcsc-css';
    st.textContent = `
      .fcsc-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 8px}
      .fcsc-tab{padding:7px 14px;border-radius:999px;border:1px solid var(--fc-edge,#ccc);background:var(--fc-subtle,#f3f0e8);color:var(--fc-ink,#1c1917);font:700 12.5px/1.2 inherit;cursor:pointer}
      .fcsc-tab.active{background:var(--fc-accent,#1f6f54);border-color:var(--fc-accent,#1f6f54);color:#fff}
      .fcsc-drop{border:2px dashed var(--fc-edge,#ccc);border-radius:12px;padding:16px;text-align:center;background:var(--fc-subtle,#f3f0e8);display:flex;flex-direction:column;align-items:center;gap:10px}
      .fcsc-preview{max-height:220px;max-width:100%;border-radius:10px;border:1px solid var(--fc-edge,#ddd);object-fit:contain}
      .fcsc-items{display:flex;flex-direction:column;gap:6px;margin-top:8px}
      .fcsc-item{display:grid;grid-template-columns:1fr 82px auto auto;gap:8px;align-items:center;padding:7px 10px;border-radius:8px;border:1px solid var(--fc-edge,#ddd);background:var(--fc-subtle,#f3f0e8);font-size:13px}
      .fcsc-video{width:100%;max-height:240px;border-radius:10px;background:#000;object-fit:cover}
      .fcsc-cfg{display:grid;grid-template-columns:1.4fr 1fr auto;gap:8px;align-items:end;margin:6px 0}
      @media(max-width:680px){.fcsc-cfg{grid-template-columns:1fr}.fcsc-item{grid-template-columns:1fr 72px auto}}
    `;
    document.head.append(st);
  }

  function loadVisionCfg() {
    try {
      const raw = JSON.parse(localStorage.getItem(OLLAMA_KEY) || '{}');
      return {
        url: raw.url || 'http://192.168.43.8:11434',
        model: raw.model || 'gemma3:4b',
      };
    } catch { return { url: 'http://192.168.43.8:11434', model: 'gemma3:4b' }; }
  }
  function saveVisionCfg(cfg) {
    try { localStorage.setItem(OLLAMA_KEY, JSON.stringify(cfg)); } catch {}
  }

  function loadUpcCache() {
    try { return JSON.parse(localStorage.getItem(UPC_KEY) || '{}') || {}; } catch { return {}; }
  }
  function saveUpc(code, entry) {
    try {
      const all = loadUpcCache();
      all[String(code).trim()] = entry;
      localStorage.setItem(UPC_KEY, JSON.stringify(all));
    } catch {}
  }

  // Grocery receipt abbreviation expander (local regex dictionary)
  const RECEIPT_MAP = [
    [/\b(chkn|chk)\s*(brst|breast)?\b/gi, 'chicken breast'],
    [/\b(grd|grnd)\s*(trky|turkey)\b/gi, 'ground turkey'],
    [/\b(grd|grnd)\s*(bf|beef)\b/gi, 'ground beef'],
    [/\bspnch\b/gi, 'baby spinach'],
    [/\bbrcc?li\b/gi, 'broccoli'],
    [/\btmt(o|oes)?\b/gi, 'tomatoes'],
    [/\bptto(es)?\b/gi, 'potatoes'],
    [/\bmshrm(s)?\b/gi, 'mushrooms'],
    [/\bavcdo(s)?\b/gi, 'avocado'],
    [/\bwhl\s*mlk\b/gi, 'whole milk'],
    [/\bmlk\b/gi, 'milk'],
    [/\bchdr\b/gi, 'cheddar cheese'],
    [/\bmozz\b/gi, 'mozzarella cheese'],
    [/\bparm\b/gi, 'parmesan cheese'],
    [/\bgrk\s*yg(rt|t)?\b/gi, 'greek yogurt'],
    [/\bbttr\b/gi, 'butter'],
    [/\bolv\s*oil\b/gi, 'olive oil'],
    [/\bslmn\b/gi, 'salmon'],
    [/\bshrmp\b/gi, 'shrimp'],
    [/\blntls?\b/gi, 'lentils'],
    [/\bblk\s*bns?\b/gi, 'black beans'],
    [/\bgarlc\b/gi, 'garlic'],
    [/\bonin(s)?\b/gi, 'onion'],
    [/\bstrwbry\b/gi, 'strawberries'],
    [/\bblubry\b/gi, 'blueberries'],
    [/\bbnna(s)?\b/gi, 'banana'],
  ];

  function parseReceiptText(text) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const items = [];
    let totalCost = 0;
    const skipRx = /^(subtotal|total|tax|change|cash|visa|mastercard|debit|credit|thank you|store|tel|date|time|balance|savings)/i;

    for (const raw of lines) {
      if (skipRx.test(raw)) continue;
      // Extract trailing price if present (e.g. "3.99" or "$8.45 F")
      const priceM = raw.match(/\$?\s*(\d+\.\d{2})\s*[A-Z]?$/);
      const price = priceM ? Number(priceM[1]) : 0;
      let clean = raw
        .replace(/\$?\s*(\d+\.\d{2})\s*[A-Z]?$/, '')
        .replace(/^\d{5,}\s+/, '') // strip leading SKU/UPC
        .replace(/\b(org|organic|gv|great value|ks|kirkland|fresh|bnls|sknls)\b/gi, '')
        .replace(/[^a-zA-Z0-9\s./-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!clean || clean.length < 2) continue;

      for (const [rx, rep] of RECEIPT_MAP) clean = clean.replace(rx, rep);
      // Guess weight in grams from text or default 250g
      let grams = 250;
      const lbM = clean.match(/(\d+(?:\.\d+)?)\s*lb/i);
      const ozM = clean.match(/(\d+(?:\.\d+)?)\s*oz/i);
      if (lbM) grams = Math.round(Number(lbM[1]) * 453.6);
      else if (ozM) grams = Math.round(Number(ozM[1]) * 28.35);

      const label = clean.replace(/\b\d+(?:\.\d+)?\s*(lb|oz|gal|ct|pk)\b/gi, '').replace(/\s+/g, ' ').trim() || clean;
      items.push({ name: label.toLowerCase(), grams, price });
      totalCost += price;
    }
    return { items, totalCost: Math.round(totalCost * 100) / 100 };
  }

  async function runLocalVision(base64NoPrefix, cfg) {
    const prompt =
      'Identify all visible food items in this photo (fridge, counter, grocery haul, or plated meal). ' +
      'Respond ONLY with a JSON array of objects like [{"name":"chicken breast","grams":300},{"name":"baby spinach","grams":120}]. ' +
      'No markdown, no commentary, JSON array only.';
    const endpoint = cfg.url.replace(/\/+$/, '') + '/api/generate';
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: cfg.model,
        prompt,
        images: [base64NoPrefix],
        stream: false,
      }),
    });
    if (!res.ok) throw new Error(`Local Vision HTTP ${res.status}`);
    const data = await res.json();
    const raw = String(data.response || '');
    const m = raw.match(/\[[\s\S]*\]/);
    if (!m) throw new Error('Vision model did not return a JSON food list.');
    const parsed = JSON.parse(m[0]);
    return parsed
      .filter((x) => x && x.name)
      .map((x) => ({ name: String(x.name).trim().toLowerCase(), grams: Math.max(10, Math.round(Number(x.grams) || 150)), price: 0 }));
  }

  function openScanner(initialTab = 'photo') {
    let tab = initialTab;
    let detected = [];
    let photoDataUrl = '';
    let visionStatus = '';
    let receiptTotal = 0;
    let stream = null;
    let scanTimer = null;
    const cfg = loadVisionCfg();

    const back = mk('div', 'fcc-backdrop');
    const win = mk('div', 'fcc-win');
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-modal', 'true');
    win.setAttribute('aria-label', 'Snap to Pantry, Barcode & Receipt Scanner');
    back.append(win);

    const stopCam = () => {
      if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
      if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    };
    const close = () => {
      stopCam();
      document.removeEventListener('keydown', onKey);
      back.remove();
    };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });

    function addDetected(name, grams = 150, price = 0) {
      const clean = String(name || '').trim().toLowerCase();
      if (!clean) return;
      detected.push({ name: clean, grams: Math.max(5, Math.round(Number(grams) || 150)), price: Number(price) || 0 });
    }

    function sendToPantry(andSearch) {
      if (!detected.length) return;
      const names = detected.map((d) => d.name).join(', ');
      if (window.FoodCraftPantry) window.FoodCraftPantry.addItems(names);
      if (A() && A().showToast) A().showToast(`Added ${detected.length} item(s) to My Pantry.`);
      if (andSearch) {
        close();
        if (A()) { A().state.ideasClassic = false; A().goTab('ideas'); }
        setTimeout(() => window.FoodCraftPantry && window.FoodCraftPantry.find(), 120);
      }
    }

    function sendToFridge() {
      if (!detected.length) return;
      try {
        const cur = JSON.parse(localStorage.getItem('foodcraft-fridge-v1') || '[]');
        const exp = new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10);
        detected.forEach((d) => cur.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: d.name, expires: exp }));
        localStorage.setItem('foodcraft-fridge-v1', JSON.stringify(cur));
        if (A() && A().showToast) A().showToast(`Added ${detected.length} item(s) to Fridge Expiry Tracker.`);
      } catch {}
    }

    function draw() {
      win.textContent = '';

      const head = mk('div', 'fcc-head');
      head.append(mk('h2', null, '📸 Snap to Pantry, Barcode & Receipt Intake'), btn('✕ Close', '', close));

      const tabs = mk('div', 'fcsc-tabs');
      [
        ['photo', '📸 Snap Photo (Fridge / Plate)'],
        ['barcode', '📦 Phone Barcode Scan'],
        ['receipt', '🧾 Grocery Receipt'],
      ].forEach(([id, lbl]) => {
        const b = mk('button', 'fcsc-tab' + (tab === id ? ' active' : ''), lbl);
        b.type = 'button';
        b.onclick = () => { stopCam(); tab = id; draw(); };
        tabs.append(b);
      });

      const body = mk('div');

      if (tab === 'photo') {
        const cfgRow = mk('div', 'fcsc-cfg');
        const uIn = mk('input', 'fca-input'); uIn.value = cfg.url; uIn.placeholder = 'http://192.168.43.8:11434';
        const mIn = mk('input', 'fca-input'); mIn.value = cfg.model; mIn.placeholder = 'gemma3:4b or qwen2.5vl';
        const saveCfgBtn = btn('Save LAN Vision', 'fca-btn-sm', () => {
          cfg.url = uIn.value.trim() || 'http://192.168.43.8:11434';
          cfg.model = mIn.value.trim() || 'gemma3:4b';
          saveVisionCfg(cfg);
          if (A() && A().showToast) A().showToast('Saved local Ollama vision settings.');
        });
        const wrapLbl = (t, inp) => { const l = mk('label'); l.style.cssText = 'display:flex;flex-direction:column;gap:3px;font-size:11px;font-weight:700;color:var(--fc-muted)'; l.append(mk('span', null, t), inp); return l; };
        cfgRow.append(wrapLbl('Local Ollama / llama.cpp URL (LAN only)', uIn), wrapLbl('Vision Model', mIn), saveCfgBtn);

        const drop = mk('div', 'fcsc-drop');
        const fileIn = mk('input');
        fileIn.type = 'file';
        fileIn.accept = 'image/*';
        fileIn.setAttribute('capture', 'environment');
        fileIn.style.display = 'none';
        fileIn.onchange = () => {
          const f = fileIn.files && fileIn.files[0];
          if (!f) return;
          const reader = new FileReader();
          reader.onload = () => {
            photoDataUrl = String(reader.result || '');
            visionStatus = 'Photo ready — click "Analyze with Local Vision" or tap quick foods below.';
            draw();
          };
          reader.readAsDataURL(f);
        };

        if (photoDataUrl) {
          const img = mk('img', 'fcsc-preview');
          img.src = photoDataUrl;
          drop.append(img);
        }
        const pBtns = mk('div', 'fcp-row');
        pBtns.append(
          fileIn,
          btn('📷 Take / Choose Food Photo', 'fca-btn-primary', () => fileIn.click()),
        );
        if (photoDataUrl) {
          pBtns.append(
            btn('✨ Analyze with Local Vision', '', async () => {
              visionStatus = `Sending photo to ${cfg.url} (${cfg.model})…`;
              draw();
              try {
                const b64 = photoDataUrl.split(',')[1] || '';
                const found = await runLocalVision(b64, cfg);
                found.forEach((x) => addDetected(x.name, x.grams, 0));
                visionStatus = `Local Vision found ${found.length} item(s) — USDA calories calculated below!`;
              } catch (err) {
                visionStatus = `Local Vision unreachable (${err.message}). Use quick-tag chips below — works 100% offline!`;
              }
              draw();
            }),
          );
        }
        drop.append(pBtns);
        if (visionStatus) drop.append(mk('div', 'fcp-note', visionStatus));

        // Fast Offline Tap-to-Tag chips (works even when Ollama is off!)
        const quickRow = mk('div', 'fcm-goals');
        quickRow.append(mk('span', 'fcp-note', 'Quick-tap visible foods:'));
        [['chicken breast', 200], ['ground turkey', 225], ['salmon', 170], ['eggs', 100], ['baby spinach', 60], ['broccoli', 120], ['rice', 180], ['pasta', 100], ['avocado', 150], ['cheddar cheese', 40]].forEach(([n, g]) => {
          quickRow.append(btn(`+ ${n}`, 'fca-btn-sm', () => { addDetected(n, g); draw(); }));
        });

        body.append(cfgRow, drop, quickRow);
      } else if (tab === 'barcode') {
        const upcRow = mk('div', 'fcp-row');
        const codeIn = mk('input', 'fca-input grow');
        codeIn.placeholder = 'Scan or type UPC barcode (e.g. 041196910759)';
        const lookup = (code) => {
          const clean = String(code || '').trim();
          if (!clean) return;
          const cache = loadUpcCache();
          if (cache[clean]) {
            addDetected(cache[clean].name, cache[clean].grams);
            if (A() && A().showToast) A().showToast(`Matched saved UPC ${clean}: ${cache[clean].name}`);
            draw();
            return;
          }
          const name = prompt(`New UPC ${clean} — enter food name (saved locally for future scans):`, '');
          if (!name) return;
          const grams = Number(prompt('Package / serving weight in grams:', '250')) || 250;
          saveUpc(clean, { name: name.trim().toLowerCase(), grams });
          addDetected(name, grams);
          draw();
        };
        codeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') lookup(codeIn.value); });

        const camBox = mk('div');
        camBox.style.marginTop = '10px';
        const startCamBtn = btn('📷 Start Phone Camera Barcode Scanner', 'fca-btn-primary', async () => {
          if (!('BarcodeDetector' in window)) {
            if (A() && A().showToast) A().showToast('BarcodeDetector works on Chrome/Android — type or paste UPC above.');
            return;
          }
          try {
            stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
            const vid = mk('video', 'fcsc-video');
            vid.srcObject = stream;
            vid.setAttribute('playsinline', '');
            await vid.play();
            camBox.textContent = '';
            camBox.append(vid);
            const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] });
            scanTimer = setInterval(async () => {
              try {
                const hits = await detector.detect(vid);
                if (hits && hits.length) {
                  const val = hits[0].rawValue;
                  stopCam();
                  codeIn.value = val;
                  lookup(val);
                }
              } catch {}
            }, 350);
          } catch (err) {
            if (A() && A().showToast) A().showToast('Camera unavailable: ' + err.message);
          }
        });

        upcRow.append(codeIn, btn('Lookup / Save UPC', '', () => lookup(codeIn.value)));
        const camRow = mk('div', 'fcp-row');
        camRow.style.marginTop = '8px';
        camRow.append(
          startCamBtn,
          btn('⚡ Full-Screen Continuous Scanner (USB + Phone)', '', () => window.open('./scan.html', '_blank')),
        );
        body.append(
          mk('div', 'fcp-note', 'Point your phone camera at any grocery barcode (or type the UPC). Every product you label is remembered locally forever.'),
          upcRow,
          camRow,
          camBox,
        );
      } else {
        // Receipt tab
        const ta = mk('textarea', 'fca-input');
        ta.rows = 7;
        ta.style.width = '100%';
        ta.style.boxSizing = 'border-box';
        ta.placeholder = 'Paste grocery receipt lines here (abbreviations auto-expanded!):\n\nORG BABY SPINACH 5OZ   3.99\nCHKN BRST BNLS 1.5LB   8.49\nGRD TRKY 93% 1.25LB    6.25\nAVCDOS 3CT             4.50\nGV WHL MLK 1GAL        3.48';
        const rRow = mk('div', 'fcp-row');
        rRow.style.marginTop = '8px';
        rRow.append(
          btn('🧾 Parse Receipt into Pantry', 'fca-btn-primary', () => {
            const res = parseReceiptText(ta.value);
            res.items.forEach((x) => addDetected(x.name, x.grams, x.price));
            receiptTotal = Math.round((receiptTotal + res.totalCost) * 100) / 100;
            draw();
          }),
          btn('Try Sample Receipt', 'fca-btn-sm', () => {
            ta.value = 'ORG BABY SPINACH 5OZ 3.99\nCHKN BRST BNLS 1.5LB 8.49\nGRD TRKY 1.25LB 6.25\nAVCDOS 4.50\nGARLC 1.25';
          }),
        );
        body.append(
          mk('div', 'fcp-note', 'Paste receipt text from a store email or OCR scan — automatically expands grocery abbreviations, calculates total USDA calories, and links the receipt total to MoneyCraft.'),
          ta,
          rRow,
        );
      }

      // Live USDA Calorie & Macro Inventory List for all detected items
      const invBox = mk('div');
      invBox.style.marginTop = '12px';
      if (detected.length) {
        const N = window.FoodCraftNutrition;
        const analysis = N
          ? N.analyzeRecipe({ servings: 1, ingredients: detected.map((d) => `${d.grams} g ${d.name}`) }, 1)
          : null;
        if (analysis) {
          const p = analysis.perServing;
          const pills = mk('div', 'fcn-pills');
          pills.append(
            mk('span', 'fcn-pill kcal', `Total: ${p.kcal} kcal`),
            mk('span', 'fcn-pill', `Protein ${p.protein}g`),
            mk('span', 'fcn-pill', `Carbs ${p.carbs}g`),
            mk('span', 'fcn-pill', `Fat ${p.fat}g`),
            mk('span', 'fcn-pill', `Sodium ${p.sodium}mg`),
          );
          if (receiptTotal > 0) pills.append(mk('span', 'fcn-pill', `Receipt $${receiptTotal.toFixed(2)}`));
          invBox.append(pills);
        }

        const list = mk('div', 'fcsc-items');
        detected.forEach((d, idx) => {
          const row = mk('div', 'fcsc-item');
          const nIn = mk('input', 'fca-input'); nIn.value = d.name; nIn.onchange = (e) => { d.name = e.target.value; draw(); };
          const gIn = mk('input', 'fca-input'); gIn.type = 'number'; gIn.value = String(d.grams); gIn.title = 'Estimated grams'; gIn.onchange = (e) => { d.grams = Math.max(5, Number(e.target.value) || 100); draw(); };
          const oneCal = N ? N.analyzeRecipe({ servings: 1, ingredients: [`${d.grams} g ${d.name}`] }, 1).perServing.kcal : 0;
          row.append(
            nIn,
            gIn,
            mk('span', 'fcp-note', `${d.grams}g · ${oneCal} kcal`),
            btn('✕', 'fca-btn-sm', () => { detected.splice(idx, 1); draw(); }),
          );
          list.append(row);
        });
        invBox.append(list);
      }

      const foot = mk('div', 'fcp-row');
      foot.style.marginTop = '12px';
      if (detected.length) {
        foot.append(
          btn('🍳 Add to Pantry & Find Recipes', 'fca-btn-primary', () => sendToPantry(true)),
          btn('+ Add to Pantry', '', () => sendToPantry(false)),
          btn('🧊 Add to Fridge Expiry', '', sendToFridge),
        );
        if (receiptTotal > 0) {
          foot.append(btn(`💰 Log $${receiptTotal.toFixed(2)} in MoneyCraft`, 'fca-btn-sm', () => window.open('/craft/moneycraft/#/transactions?new=1', '_blank')));
        }
      }
      foot.append(mk('span', 'grow'), btn('Close', '', close));

      win.append(head, tabs, body, invBox, foot);
    }

    draw();
    document.body.append(back);
  }

  window.FoodCraftScanner = { openScanner, parseReceiptText, version: 1 };
})();
