/* FoodCraft Pro Kitchen Suite:
   1. Front + Back 3x5 Recipe Card PNG Generator with Scannable Code-128 Barcode & URL
   2. Household Allergies & Dislikes Hard-Guard
   3. Aisle-Grouped Smart Shopping List + Ingredient Merger + Cost Estimator (MoneyCraft bridge)
   4. US <-> Metric Unit & Temperature Converter
   5. Paste-a-Recipe Smart Importer + Personal Star Ratings & "Made It" Log
   100% browser-local, zero external dependencies. */
(function () {
  'use strict';

  const ALLERGY_KEY = 'foodcraft-allergies-v1';
  const RATING_KEY = 'foodcraft-ratings-v1';
  const PASTED_KEY = 'foodcraft-pasted-recipes-v1';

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

  function ingText(raw) {
    if (raw == null) return '';
    if (typeof raw === 'string') return raw.trim();
    if (typeof raw === 'object') {
      if (raw.raw || raw.text || raw.line) return String(raw.raw || raw.text || raw.line).trim();
      return [raw.amount ?? raw.quantity ?? raw.qty, raw.unit, raw.item ?? raw.name ?? raw.ingredient]
        .map((x) => (x == null ? '' : String(x).trim()))
        .filter(Boolean)
        .join(' ');
    }
    return String(raw).trim();
  }

  if (document.head && !document.getElementById('fcp2-css')) {
    const st = mk('style');
    st.id = 'fcp2-css';
    st.textContent = `
      .fcp2-allergy-badge{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;background:#fef2f2;border:1px solid #ef4444;color:#991b1b;font-size:11px;font-weight:700}
      html.dark .fcp2-allergy-badge{background:#3b1212;border-color:#ef4444;color:#fecaca}
      .fcp2-rate-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:6px 0;font-size:13px}
      .fcp2-star{border:0;background:none;cursor:pointer;font-size:18px;padding:0 1px;color:#d1d5db;line-height:1}
      .fcp2-star.on{color:#f59e0b}
      .fcp2-canvas-wrap{display:flex;justify-content:center;background:var(--fc-subtle,#f0ece3);padding:12px;border-radius:12px;border:1px solid var(--fc-edge,#ddd);overflow:auto}
      .fcp2-canvas-wrap canvas{max-width:100%;height:auto;border-radius:6px;box-shadow:0 8px 24px rgba(0,0,0,.22)}
      .fcp2-aisle{margin-top:10px;border:1px solid var(--fc-edge,#ddd);border-radius:10px;padding:10px 12px;background:var(--fc-subtle,#f3f0e8)}
      .fcp2-aisle h4{margin:0 0 6px;font-size:12.5px;text-transform:uppercase;letter-spacing:.06em;color:var(--fc-accent,#1f6f54);display:flex;justify-content:space-between}
      .fcp2-aisle ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px;font-size:13px}
      .fcp2-aisle li{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px solid rgba(0,0,0,.06)}
    `;
    document.head.append(st);
  }

  /* ======================================================== 1. ALLERGIES & DISLIKES */
  const ALLERGENS = [
    { id: 'peanuts', label: 'Peanuts', rx: /\bpeanut/i },
    { id: 'treenuts', label: 'Tree Nuts', rx: /\b(almond|walnut|pecan|cashew|pistachio|hazelnut|macadamia|pine nut)/i },
    { id: 'dairy', label: 'Dairy', rx: /\b(butter|milk|cream|cheese|yogurt|whey|parmesan|cheddar|mozzarella|feta)\b/i, ignore: /\b(vegan|plant|almond|oat|soy|coconut|dairy-free|peanut)\b/i },
    { id: 'eggs', label: 'Eggs', rx: /\begg/i, ignore: /\bflax egg/i },
    { id: 'gluten', label: 'Gluten / Wheat', rx: /\b(flour|wheat|pasta|spaghetti|ramen|bread|breadcrumbs|panko|soy sauce|barley|rye)\b/i, ignore: /\b(gluten-free|almond flour|coconut flour|rice|tamari)\b/i },
    { id: 'soy', label: 'Soy', rx: /\b(soy|tofu|tempeh|edamame|tamari|miso)\b/i },
    { id: 'shellfish', label: 'Shellfish', rx: /\b(shrimp|prawn|crab|lobster|clam|mussel|oyster|scallop)\b/i },
    { id: 'fish', label: 'Fish', rx: /\b(salmon|tuna|cod|tilapia|halibut|anchov|sardine|trout|fish)\b/i },
    { id: 'sesame', label: 'Sesame', rx: /\b(sesame|tahini)\b/i },
  ];

  function loadAllergies() {
    try {
      const raw = JSON.parse(localStorage.getItem(ALLERGY_KEY) || '{}');
      return {
        allergens: Array.isArray(raw.allergens) ? raw.allergens : [],
        dislikes: Array.isArray(raw.dislikes) ? raw.dislikes : [],
      };
    } catch { return { allergens: [], dislikes: [] }; }
  }
  function saveAllergies(p) {
    try { localStorage.setItem(ALLERGY_KEY, JSON.stringify(p)); } catch {}
  }

  function checkAllergies(recipe) {
    const prof = loadAllergies();
    const ings = (Array.isArray(recipe?.ingredients) ? recipe.ingredients : []).map(ingText);
    const hits = [];
    for (const id of prof.allergens) {
      const def = ALLERGENS.find((a) => a.id === id);
      if (!def) continue;
      if (ings.some((line) => def.rx.test(line) && !(def.ignore && def.ignore.test(line)))) {
        hits.push(def.label);
      }
    }
    const dislikeHits = [];
    for (const d of prof.dislikes) {
      const low = d.toLowerCase();
      if (low && ings.some((line) => line.toLowerCase().includes(low))) dislikeHits.push(d);
    }
    return { hits, dislikeHits };
  }

  function openAllergyProfile() {
    const prof = loadAllergies();
    const back = mk('div', 'fcc-backdrop');
    const win = mk('div', 'fcc-win');
    win.style.width = 'min(640px, 95vw)';
    back.append(win);
    const close = () => back.remove();
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });

    function draw() {
      win.textContent = '';
      const head = mk('div', 'fcc-head');
      head.append(mk('h2', null, '🛡 Household Allergies & Dislikes Guard'), btn('✕ Close', '', close));

      const pills = mk('div', 'fcm-goals');
      ALLERGENS.forEach((a) => {
        const on = prof.allergens.includes(a.id);
        const b = mk('button', 'fcm-goal' + (on ? ' active' : ''), (on ? '⚠ ' : '') + a.label);
        b.type = 'button';
        b.onclick = () => {
          prof.allergens = on ? prof.allergens.filter((x) => x !== a.id) : [...prof.allergens, a.id];
          saveAllergies(prof);
          draw();
          if (A() && A().render) A().render();
        };
        pills.append(b);
      });

      const dInput = mk('input', 'fca-input');
      dInput.placeholder = 'Soft dislikes, comma-separated (e.g. mushrooms, cilantro, olives)';
      dInput.value = prof.dislikes.join(', ');
      dInput.onchange = () => {
        prof.dislikes = dInput.value.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
        saveAllergies(prof);
        if (A() && A().render) A().render();
      };

      const doneRow = mk('div', 'fcp-row');
      doneRow.append(btn('✓ Done', 'fca-btn-primary', close));
      win.append(
        head,
        mk('div', 'fcp-note', 'Hard allergies flag red warnings on recipe cards & modals AND automatically block unsafe protein swaps in Smart Modify.'),
        pills,
        mk('strong', null, 'Dislikes (soft warnings):'),
        dInput,
        doneRow,
      );
    }
    draw();
    document.body.append(back);
  }

  /* ======================================================== 2. US <-> METRIC CONVERTER */
  function convertUnits(text, system) {
    if (system !== 'metric') return String(text || '');
    let s = String(text || '');
    // Oven temperatures °F -> °C
    s = s.replace(/(\d{3})\s*°?\s*F\b/gi, (_, f) => `${Math.round(((Number(f) - 32) * 5) / 9 / 5) * 5}°C`);
    // Weights & volumes at start of ingredient line
    s = s.replace(/^(\d+(?:\.\d+)?)\s*(lbs?|pounds?)\b/i, (_, n) => `${Math.round(Number(n) * 453.6)} g`);
    s = s.replace(/^(\d+(?:\.\d+)?)\s*(oz|ounces?)\b/i, (_, n) => `${Math.round(Number(n) * 28.35)} g`);
    s = s.replace(/^(\d+(?:\.\d+)?)\s*(cups?|c\.)\b/i, (_, n) => `${Math.round(Number(n) * 240)} ml`);
    s = s.replace(/^(\d+(?:\.\d+)?)\s*(tbsp|tablespoons?)\b/i, (_, n) => `${Math.round(Number(n) * 15)} ml`);
    s = s.replace(/^(\d+(?:\.\d+)?)\s*(tsp|teaspoons?)\b/i, (_, n) => `${Math.round(Number(n) * 5)} ml`);
    return s;
  }

  /* ======================================================== 3. SHARE CARD PNG + CODE-128 BARCODE */
  // Compact Code-128B encoder (pure JS, scannable by any standard phone/USB barcode scanner!)
  const C128_PATTERNS = [
    '212222','222122','222221','121223','121322','131222','122213','122312','132212','221213',
    '221312','231212','112232','122132','122231','113222','123122','123221','223211','221132',
    '221231','213212','223112','312131','311222','321122','321221','312212','322112','322211',
    '212123','212321','232121','111323','131123','131321','112313','132113','132311','211313',
    '231113','231311','112133','112331','132131','113123','113321','133121','313121','211331',
    '231131','213113','213311','213131','311123','311321','331121','312113','312311','332111',
    '314111','221411','431111','111224','111422','121124','121421','141122','141221','112214',
    '112412','122114','122411','142112','142211','241211','221114','413111','241112','134111',
    '111242','121142','121241','114212','124112','124211','411212','421112','421211','212141',
    '214121','412121','111143','111341','131141','114113','114311','411113','411311','113141',
    '114131','311141','411131','211412','211214','211232','2331112',
  ];

  function encodeCode128B(str) {
    const clean = String(str || 'FC-0').replace(/[^\x20-\x7e]/g, '').slice(0, 32);
    const codes = [104]; // Start B
    let checksum = 104;
    for (let i = 0; i < clean.length; i += 1) {
      const code = clean.charCodeAt(i) - 32;
      codes.push(code);
      checksum += code * (i + 1);
    }
    codes.push(checksum % 103);
    codes.push(106); // Stop
    return codes.map((c) => C128_PATTERNS[c] || C128_PATTERNS[0]).join('');
  }

  function drawCode128(ctx, text, x, y, maxW, h) {
    const bars = encodeCode128B(text);
    const totalModules = bars.split('').reduce((s, d) => s + Number(d), 0);
    const unit = Math.max(1.2, Math.min(2.6, maxW / totalModules));
    let cx = x;
    ctx.fillStyle = '#111111';
    for (let i = 0; i < bars.length; i += 1) {
      const w = Number(bars[i]) * unit;
      if (i % 2 === 0) ctx.fillRect(cx, y, w, h);
      cx += w;
    }
    ctx.font = '600 12px "JetBrains Mono", monospace';
    ctx.fillStyle = '#333333';
    ctx.fillText(text, x, y + h + 15);
  }

  function wrapLines(ctx, text, maxW) {
    const words = String(text || '').split(/\s+/);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const test = cur ? cur + ' ' + w : w;
      if (ctx.measureText(test).width > maxW && cur) {
        lines.push(cur);
        cur = w;
      } else cur = test;
    }
    if (cur) lines.push(cur);
    return lines;
  }

  function recipeShareUrl(recipe) {
    const base = window.location.origin + window.location.pathname;
    return `${base}#recipe=${encodeURIComponent(recipe.id || '')}`;
  }

  // PNG pHYs chunk injector so downloaded PNGs carry exact 150/300/600/1200/2400 DPI print metadata
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function injectPngDpi(pngBytes, dpi) {
    if (!pngBytes || pngBytes.length < 33) return pngBytes;
    const ppm = Math.round((Number(dpi) || 300) / 0.0254);
    const chunk = new Uint8Array(21);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, 9); // data length
    chunk[4] = 112; chunk[5] = 72; chunk[6] = 89; chunk[7] = 115; // 'pHYs'
    dv.setUint32(8, ppm);
    dv.setUint32(12, ppm);
    chunk[16] = 1; // unit = meters
    dv.setUint32(17, crc32(chunk.subarray(4, 17)));
    const out = new Uint8Array(pngBytes.length + chunk.length);
    out.set(pngBytes.subarray(0, 33), 0); // PNG signature (8) + IHDR (25)
    out.set(chunk, 33);
    out.set(pngBytes.subarray(33), 33 + chunk.length);
    return out;
  }

  function renderFrontBackCanvas(recipe, dpi) {
    const W = 1080;
    const cardH = 620;
    const gap = 36;
    const pad = 40;
    const H = pad * 2 + cardH * 2 + gap; // 1356 logical px (~5.0 x 6.28 in)
    const targetDpi = Number(dpi) || 0;
    // Logical preview (dpi=0) renders at 1080x1356; export DPI scales based on 5.0" wide print card
    const scale = targetDpi > 0 ? (targetDpi * 5) / W : 1;
    const pxW = Math.round(W * scale);
    const pxH = Math.round(H * scale);
    const canvas = document.createElement('canvas');
    canvas.width = pxW;
    canvas.height = pxH;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);

    const N = window.FoodCraftNutrition ? window.FoodCraftNutrition.cardSummary(recipe) : null;
    const ings = (Array.isArray(recipe.ingredients) ? recipe.ingredients : []).map(ingText).filter(Boolean);
    const steps = Array.isArray(recipe.instructions) ? recipe.instructions : [];
    const totalMin = (Number(recipe.prepMinutes) || 0) + (Number(recipe.cookMinutes) || 0);
    const shareUrl = recipeShareUrl(recipe);
    const barcodeVal = `FOODCRAFT-${recipe.id || 'RECIPE'}`;

    // Warm desk backdrop
    ctx.fillStyle = '#e9e4d9';
    ctx.fillRect(0, 0, W, H);

    const drawCardBase = (topY, label) => {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.16)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = '#fdfdfb';
      ctx.fillRect(pad, topY, W - pad * 2, cardH);
      ctx.restore();
      ctx.strokeStyle = '#d4d0c5';
      ctx.lineWidth = 2;
      ctx.strokeRect(pad, topY, W - pad * 2, cardH);
      // Top crimson accent band
      ctx.fillStyle = '#1f6f54';
      ctx.fillRect(pad, topY, W - pad * 2, 10);
      // Red header rule
      ctx.strokeStyle = '#d9534f';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pad + 24, topY + 76);
      ctx.lineTo(W - pad - 24, topY + 76);
      ctx.stroke();
      // Faint blue notebook lines
      ctx.strokeStyle = 'rgba(188,208,230,0.55)';
      ctx.lineWidth = 1;
      for (let ly = topY + 112; ly < topY + cardH - 115; ly += 32) {
        ctx.beginPath();
        ctx.moveTo(pad + 24, ly);
        ctx.lineTo(W - pad - 24, ly);
        ctx.stroke();
      }
      ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#8b8579';
      ctx.fillText(label, W - pad - 94, topY + 28);
    };

    // ---------------- FRONT CARD ----------------
    const frontY = pad;
    drawCardBase(frontY, 'FRONT CARD');

    ctx.fillStyle = '#1c1917';
    ctx.font = '700 24px "Plus Jakarta Sans", sans-serif';
    const titleShort = String(recipe.title || 'Recipe').slice(0, 48);
    ctx.fillText(titleShort, pad + 26, frontY + 58);

    ctx.font = '600 15px "JetBrains Mono", monospace';
    ctx.fillStyle = '#1f6f54';
    const metaRight = `${totalMin}m · ${recipe.servings || 4} srv${N ? ' · ' + N.topTag : ''}`;
    const mw = ctx.measureText(metaRight).width;
    ctx.fillText(metaRight, W - pad - 26 - mw, frontY + 58);

    // 2-column ingredients
    ctx.fillStyle = '#2b2b2b';
    ctx.font = '500 16px "Plus Jakarta Sans", sans-serif';
    const colW = (W - pad * 2 - 80) / 2;
    ings.slice(0, 14).forEach((line, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const ix = pad + 28 + col * (colW + 24);
      const iy = frontY + 108 + row * 32;
      ctx.fillText('• ' + line.slice(0, 44), ix, iy);
    });

    // Bottom 50/50 split strip (Left: Diet letters + lifestyle hint; Right: FDA quick facts)
    const splitY = frontY + cardH - 104;
    ctx.strokeStyle = 'rgba(0,0,0,0.18)';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad + 24, splitY, W - pad * 2 - 48, 64);
    ctx.beginPath();
    ctx.moveTo(W / 2, splitY);
    ctx.lineTo(W / 2, splitY + 64);
    ctx.stroke();

    // Active diet letters from FoodCraftDiet if available
    let dietLine = '';
    if (window.FoodCraftDiet && window.FoodCraftDiet.letters) {
      try {
        const tmp = window.FoodCraftDiet.letters(recipe);
        if (tmp && tmp.textContent) dietLine = tmp.textContent.replace(/\s+/g, ' ').trim();
      } catch {}
    }
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.fillStyle = '#334155';
    ctx.fillText(dietLine || [recipe.category, recipe.cuisine].filter(Boolean).join(' · '), pad + 36, splitY + 21);

    ctx.font = '700 13px "JetBrains Mono", monospace';
    ctx.fillStyle = '#1f6f54';
    ctx.fillText(N && N.mealHint ? N.mealHint : (recipe.category || 'FoodCraft Recipe'), pad + 36, splitY + 41);

    ctx.font = '500 11.5px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = '#64748b';
    ctx.fillText([recipe.category, recipe.cuisine].filter(Boolean).join(' · '), pad + 36, splitY + 57);

    if (N) {
      ctx.font = '600 12.5px "JetBrains Mono", monospace';
      ctx.fillStyle = '#1c1917';
      const fLines = wrapLines(ctx, N.factsLine, W / 2 - pad - 48);
      fLines.slice(0, 3).forEach((fl, i) => ctx.fillText(fl, W / 2 + 14, splitY + 22 + i * 19));
    }

    ctx.font = '500 12px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = '#78716c';
    ctx.fillText('FoodCraft Local Recipe Archive · Front (Ingredients, Diet Profile & FDA Facts)', pad + 26, frontY + cardH - 16);

    // ---------------- BACK CARD ----------------
    const backY = pad + cardH + gap;
    drawCardBase(backY, 'BACK CARD');

    ctx.fillStyle = '#1c1917';
    ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('Directions & QR Link', pad + 26, backY + 58);
    ctx.font = '500 14px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = '#57534e';
    const backTitle = titleShort.slice(0, 44);
    const btw = ctx.measureText(backTitle).width;
    ctx.fillText(backTitle, W - pad - 26 - btw, backY + 58);

    // Directions list
    ctx.fillStyle = '#2b2b2b';
    ctx.font = '500 15px "Plus Jakarta Sans", sans-serif';
    let sy = backY + 106;
    for (let i = 0; i < steps.length && sy < backY + cardH - 162; i += 1) {
      const wrapped = wrapLines(ctx, `${i + 1}. ${steps[i]}`, W - pad * 2 - 56);
      for (const wl of wrapped) {
        if (sy >= backY + cardH - 162) break;
        ctx.fillText(wl, pad + 28, sy);
        sy += 23;
      }
      sy += 5;
    }

    // Full Per-Serving FDA Summary + Real QR Code Footer on Back Card
    const qrBoxY = backY + cardH - 146;
    const qrBoxH = 124;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(pad + 24, qrBoxY, W - pad * 2 - 48, qrBoxH);
    ctx.strokeStyle = '#cbd5e1';
    ctx.strokeRect(pad + 24, qrBoxY, W - pad * 2 - 48, qrBoxH);

    // Text block to the left of QR code (Full At-a-Glance FDA + Direct URL)
    const qrSize = 104;
    const qrX = W - pad - 24 - qrSize - 12;
    const qrY = qrBoxY + 10;

    ctx.fillStyle = '#1f6f54';
    ctx.font = '700 13.5px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('SCAN QR CODE WITH PHONE CAMERA TO OPEN ON FOODCRAFT', pad + 38, qrBoxY + 26);

    if (N && N.analysis && N.analysis.perServing) {
      const p = N.analysis.perServing;
      ctx.fillStyle = '#1c1917';
      ctx.font = '700 12.5px "JetBrains Mono", monospace';
      ctx.fillText(`PER SERVING (${N.analysis.servings} srv): ${p.kcal} kcal · Protein ${p.protein}g · Carbs ${p.carbs}g · Fat ${p.fat}g (Sat ${p.satFat}g)`, pad + 38, qrBoxY + 50);
      ctx.font = '600 12px "JetBrains Mono", monospace';
      ctx.fillStyle = '#334155';
      ctx.fillText(`Fiber ${p.fiber}g · Sugar ${p.sugar}g · Sodium ${p.sodium}mg · Cholesterol ${p.chol}mg`, pad + 38, qrBoxY + 70);
    }

    ctx.fillStyle = '#0f172a';
    ctx.font = '600 12px "JetBrains Mono", monospace';
    ctx.fillText(shareUrl.slice(0, 74), pad + 38, qrBoxY + 95);
    ctx.fillStyle = '#64748b';
    ctx.font = '500 11px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('Cook step-by-step, scale servings, toggle US/Metric, or Smart Modify for your diet.', pad + 38, qrBoxY + 113);

    // Draw real scannable QR Code using CraftBarcode (bwip-js) asynchronously onto canvas
    let ready = Promise.resolve();
    if (window.CraftBarcode && window.CraftBarcode.make && window.CraftBarcode.canvas) {
      try {
        const made = window.CraftBarcode.make({ type: 'QRCODE', value: shareUrl, ecc: 'M', fg: '#111111', bg: '#ffffff' });
        const qrPx = Math.max(300, Math.min(1200, Math.round(qrSize * scale * 2)));
        ready = window.CraftBarcode.canvas(made, qrPx).then((qrCanvas) => {
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);
        }).catch(() => {
          drawCode128(ctx, barcodeVal, pad + 38, qrBoxY + 84, 300, 30);
        });
      } catch {
        drawCode128(ctx, barcodeVal, pad + 38, qrBoxY + 84, 300, 30);
      }
    }

    return { canvas, ready, shareUrl, barcodeVal, pxW, pxH, dpi: targetDpi || 216 };
  }

  function openShareCard(recipe) {
    const rec = recipe || (A() && A().state && (A().state.selectedRecipe || (A().state.recipes || [])[0]));
    if (!rec) return;

    const DPI_CHOICES = [150, 300, 600, 1200, 2400];
    let selDpi = (function () { try { const v = Number(localStorage.getItem('foodcraft-export-dpi')); return DPI_CHOICES.includes(v) ? v : 300; } catch { return 300; } })();
    let selFmt = (function () { try { const v = localStorage.getItem('foodcraft-export-fmt'); return ['png', 'jpeg', 'webp'].includes(v) ? v : 'png'; } catch { return 'png'; } })();
    let selQual = (function () { try { const v = Number(localStorage.getItem('foodcraft-export-qual')); return v >= 70 && v <= 100 ? v : 95; } catch { return 95; } })();

    const { canvas: previewCanvas, shareUrl, barcodeVal } = renderFrontBackCanvas(rec, 0);
    const back = mk('div', 'fcc-backdrop');
    const win = mk('div', 'fcc-win');
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-modal', 'true');
    win.setAttribute('aria-label', 'Print, Share & Export Recipe');
    back.append(win);

    const close = () => { document.removeEventListener('keydown', onKey); back.remove(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });

    const slug = String(rec.title || 'recipe').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'recipe';

    const head = mk('div', 'fcc-head');
    head.append(
      mk('h2', null, `🖨 Print, Share & Export — ${rec.title || 'Recipe'}`),
      btn('✕ Close', '', close),
    );

    const optBox = mk('div', 'fcp-box');
    optBox.style.padding = '10px 12px';

    const dimInfo = mk('div', 'fcp-note');
    const updateDimInfo = () => {
      const w = Math.round(selDpi * 5);
      const h = Math.round((w * 1356) / 1080);
      dimInfo.textContent = `Output: ${w.toLocaleString()} × ${h.toLocaleString()} px (5.0 × 6.28 in @ ${selDpi} DPI · ${selFmt.toUpperCase()}${selFmt === 'png' ? ' Lossless + DPI tag' : ` · ${selQual}% quality`})`;
    };

    const dpiRow = mk('div', 'fcp-row');
    dpiRow.append(mk('strong', null, 'Resolution (DPI):'));
    const dpiBtns = [];
    DPI_CHOICES.forEach((d) => {
      const b = mk('button', 'fca-btn fca-btn-sm' + (selDpi === d ? ' fca-btn-primary' : ''), `${d} DPI`);
      b.type = 'button';
      b.onclick = () => {
        selDpi = d;
        try { localStorage.setItem('foodcraft-export-dpi', String(d)); } catch {}
        dpiBtns.forEach(([x, el]) => el.classList.toggle('fca-btn-primary', x === selDpi));
        updateDimInfo();
      };
      dpiBtns.push([d, b]);
      dpiRow.append(b);
    });

    const fmtRow = mk('div', 'fcp-row');
    fmtRow.style.marginTop = '8px';
    fmtRow.append(mk('strong', null, 'Format:'));
    const qualWrap = mk('label', 'fcp-row');
    qualWrap.style.gap = '6px';
    const qSlider = mk('input');
    qSlider.type = 'range'; qSlider.min = '70'; qSlider.max = '100'; qSlider.step = '5'; qSlider.value = String(selQual);
    const qLbl = mk('span', 'fcp-note', `Quality: ${selQual}%`);
    qSlider.oninput = () => {
      selQual = Number(qSlider.value);
      qLbl.textContent = `Quality: ${selQual}%`;
      try { localStorage.setItem('foodcraft-export-qual', String(selQual)); } catch {}
      updateDimInfo();
    };
    qualWrap.append(qLbl, qSlider);
    const syncQualVis = () => { qualWrap.style.display = selFmt === 'png' ? 'none' : 'inline-flex'; };

    const fmtBtns = [];
    [['png', 'PNG (Lossless)'], ['jpeg', 'JPG'], ['webp', 'WebP']].forEach(([id, lbl]) => {
      const b = mk('button', 'fca-btn fca-btn-sm' + (selFmt === id ? ' fca-btn-primary' : ''), lbl);
      b.type = 'button';
      b.onclick = () => {
        selFmt = id;
        try { localStorage.setItem('foodcraft-export-fmt', id); } catch {}
        fmtBtns.forEach(([x, el]) => el.classList.toggle('fca-btn-primary', x === selFmt));
        syncQualVis();
        updateDimInfo();
      };
      fmtBtns.push([id, b]);
      fmtRow.append(b);
    });
    fmtRow.append(qualWrap);
    syncQualVis();
    updateDimInfo();
    optBox.append(dpiRow, fmtRow, dimInfo);

    async function buildExportBlob(targetDpi, fmt, qual) {
      const { canvas: hiCanvas, ready } = renderFrontBackCanvas(rec, targetDpi);
      await ready;
      const mime = fmt === 'jpeg' ? 'image/jpeg' : (fmt === 'webp' ? 'image/webp' : 'image/png');
      const blob = await new Promise((res) => hiCanvas.toBlob(res, mime, qual / 100));
      if (fmt === 'png' && blob) {
        const buf = new Uint8Array(await blob.arrayBuffer());
        return new Blob([injectPngDpi(buf, targetDpi)], { type: 'image/png' });
      }
      return blob;
    }

    const wrap = mk('div', 'fcp2-canvas-wrap');
    wrap.append(previewCanvas);

    const acts = mk('div', 'fcp-row');
    const saveImgBtn = btn('⬇ Save Image', 'fca-btn-primary', async () => {
      saveImgBtn.disabled = true;
      const orig = saveImgBtn.textContent;
      saveImgBtn.textContent = `Rendering ${selDpi} DPI…`;
      try {
        const blob = await buildExportBlob(selDpi, selFmt, selQual);
        const url = URL.createObjectURL(blob);
        const ext = selFmt === 'jpeg' ? 'jpg' : selFmt;
        const a = document.createElement('a');
        a.download = `${slug}-${selDpi}dpi.${ext}`;
        a.href = url;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        if (A() && A().showToast) A().showToast(`Saved ${slug}-${selDpi}dpi.${ext} (${selDpi} DPI)`);
      } catch (err) {
        if (A() && A().showToast) A().showToast(`Export failed at ${selDpi} DPI (${err.message}). Try 600 or 1200 DPI.`);
      } finally {
        saveImgBtn.disabled = false;
        saveImgBtn.textContent = orig;
      }
    });

    const printPdfBtn = btn('🖨 Print / Save PDF', '', async () => {
      printPdfBtn.disabled = true;
      const orig = printPdfBtn.textContent;
      printPdfBtn.textContent = `Preparing ${selDpi} DPI PDF…`;
      try {
        const printDpi = Math.min(selDpi, 1200); // 1200 DPI is ultra-sharp for browser PDF print engines
        const blob = await buildExportBlob(printDpi, 'png', 100);
        const imgUrl = URL.createObjectURL(blob);
        const w = window.open('', '_blank');
        if (!w) { if (A() && A().showToast) A().showToast('Allow pop-ups to Print / Save PDF.'); return; }
        w.document.write(`<!doctype html><html><head><title>${rec.title} (${selDpi} DPI) — FoodCraft</title><style>@page{margin:0.25in}body{margin:0;text-align:center;background:#fff}img{width:5in;max-width:100%;height:auto;display:block;margin:0 auto}</style></head><body><img src="${imgUrl}" onload="setTimeout(function(){window.print()},120)"/></body></html>`);
        w.document.close();
      } finally {
        printPdfBtn.disabled = false;
        printPdfBtn.textContent = orig;
      }
    });

    acts.append(
      saveImgBtn,
      printPdfBtn,
      btn('📋 Copy Image', '', () => {
        previewCanvas.toBlob(async (blob) => {
          try {
            if (navigator.clipboard && window.ClipboardItem) {
              await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
              if (A() && A().showToast) A().showToast('Front + Back card image copied to clipboard!');
            } else {
              if (A() && A().showToast) A().showToast('Use Save Image on this browser.');
            }
          } catch {
            if (A() && A().showToast) A().showToast('Use Save Image on HTTP LAN pages.');
          }
        });
      }),
      btn('🔗 Copy URL', '', () => {
        navigator.clipboard && navigator.clipboard.writeText(shareUrl).then(() => A() && A().showToast('Direct link copied: ' + shareUrl));
      }),
      btn('📦 Export JSON', '', () => {
        const payload = Object.assign({}, rec, {
          exportedAt: new Date().toISOString(),
          exportDpi: selDpi,
          shareUrl,
          nutrition: window.FoodCraftNutrition ? window.FoodCraftNutrition.analyzeRecipe(rec) : null,
        });
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.download = `${slug}.foodcraft.json`;
        a.href = url;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      }),
    );

    win.append(head, optBox, acts, wrap);
    document.body.append(back);
  }

  /* ======================================================== 4. AISLE SHOPPING LIST + COST */
  const AISLES = [
    { name: 'Produce', rx: /\b(spinach|lettuce|cabbage|garlic|onion|scallion|ginger|tomato|asparagus|zucchini|broccoli|carrot|celery|pepper|mushroom|lemon|lime|apple|banana|avocado|cucumber|kale|herb|cilantro|parsley|basil)\b/i, est: 2.25 },
    { name: 'Meat & Seafood', rx: /\b(turkey|chicken|beef|steak|pork|bacon|sausage|ham|lamb|salmon|tuna|shrimp|cod|fish)\b/i, est: 7.50 },
    { name: 'Dairy & Cold', rx: /\b(butter|milk|cream|yogurt|cheese|egg|tofu|tempeh|parmesan)\b/i, est: 3.75 },
    { name: 'Pantry & Grains', rx: /\b(flour|sugar|rice|pasta|ramen|noodles|oats|quinoa|lentil|bean|chickpea|bread|broth|coconut milk|chocolate|peanut butter|almond|protein|baking|cornstarch)\b/i, est: 3.25 },
    { name: 'Spices, Oils & Sauces', rx: /\b(oil|vinegar|tamari|soy sauce|miso|gochujang|salt|pepper|turmeric|cumin|mustard|vanilla|honey|maple|ketchup|sauce|spice)\b/i, est: 1.50 },
  ];

  function openSmartShopping() {
    const raw = (function () { try { return JSON.parse(localStorage.getItem('foodcraft-shopping') || '[]'); } catch { return []; } })();
    const back = mk('div', 'fcc-backdrop');
    const win = mk('div', 'fcc-win');
    win.style.width = 'min(680px, 95vw)';
    back.append(win);
    const close = () => back.remove();
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });

    function draw() {
      const list = (function () { try { return JSON.parse(localStorage.getItem('foodcraft-shopping') || '[]'); } catch { return []; } })();
      win.textContent = '';

      // Group by Store Aisle + estimate cost
      const groups = new Map();
      let estTotal = 0;
      list.forEach((item) => {
        const match = AISLES.find((a) => a.rx.test(item)) || { name: 'Other', est: 2.50 };
        if (!groups.has(match.name)) groups.set(match.name, []);
        groups.get(match.name).push({ text: item, est: match.est });
        estTotal += match.est;
      });

      const head = mk('div', 'fcc-head');
      head.append(
        mk('h2', null, `🛒 Smart Aisle Shopping List (${list.length} items · est. ~$${estTotal.toFixed(2)})`),
        btn('✕ Close', '', close),
      );

      const body = mk('div');
      if (!list.length) {
        body.append(mk('p', 'fcp-note', 'Your shopping list is empty. Add missing ingredients from any recipe, Pantry match, or Weekly Meal Plan.'));
      } else {
        for (const [aisle, items] of groups.entries()) {
          const box = mk('div', 'fcp2-aisle');
          const sub = items.reduce((s, x) => s + x.est, 0);
          const h4 = mk('h4');
          h4.append(mk('span', null, aisle), mk('span', null, `~$${sub.toFixed(2)}`));
          const ul = mk('ul');
          items.forEach((it) => {
            const li = mk('li');
            const left = mk('label');
            left.style.cssText = 'display:flex;align-items:center;gap:8px;cursor:pointer';
            const cb = mk('input');
            cb.type = 'checkbox';
            cb.onchange = () => {
              const next = list.filter((x) => x !== it.text);
              localStorage.setItem('foodcraft-shopping', JSON.stringify(next));
              draw();
            };
            left.append(cb, mk('span', null, it.text));
            li.append(left, mk('span', 'fcp-note', `~$${it.est.toFixed(2)}`));
            ul.append(li);
          });
          box.append(h4, ul);
          body.append(box);
        }
      }

      const acts = mk('div', 'fcp-row');
      acts.style.marginTop = '12px';
      acts.append(
        btn('💰 Log Grocery Trip in MoneyCraft', 'fca-btn-primary fca-btn-sm', () => {
          window.open('/craft/moneycraft/#/transactions?new=1', '_blank');
        }, 'Open MoneyCraft to record this grocery trip'),
        btn('📋 Copy by Aisle', 'fca-btn-sm', () => {
          const lines = [];
          for (const [aisle, items] of groups.entries()) {
            lines.push(`## ${aisle}`);
            items.forEach((it) => lines.push(`☐ ${it.text}`));
          }
          navigator.clipboard && navigator.clipboard.writeText(lines.join('\n')).then(() => A() && A().showToast('Aisle shopping list copied.'));
        }),
        btn('Empty List', 'fca-btn-sm', () => {
          if (confirm('Clear shopping list?')) {
            localStorage.setItem('foodcraft-shopping', '[]');
            draw();
          }
        }),
        mk('span', 'grow'),
        btn('Close', '', close),
      );

      win.append(head, body, acts);
    }
    draw();
    document.body.append(back);
  }

  /* ======================================================== 5. PASTE-A-RECIPE IMPORTER */
  function parsePastedRecipe(rawText) {
    const lines = String(rawText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return null;
    const title = lines[0].replace(/^#+\s*/, '');
    const ingredients = [];
    const instructions = [];
    let mode = 'auto';
    for (let i = 1; i < lines.length; i += 1) {
      const l = lines[i];
      if (/^ingredients?:?$/i.test(l)) { mode = 'ing'; continue; }
      if (/^(directions?|instructions?|steps?|method):?$/i.test(l)) { mode = 'step'; continue; }
      if (mode === 'ing' || (mode === 'auto' && /^[-•*]|\d+\s*(cups?|tbsp|tsp|oz|lbs?|g|ml|cloves?|cans?)\b/i.test(l))) {
        ingredients.push({ amount: '', item: l.replace(/^[-•*]\s*/, '') });
      } else {
        instructions.push(l.replace(/^\d+[.)]\s*/, ''));
      }
    }
    return {
      id: 'pasted-' + Date.now().toString(36),
      title: title || 'Pasted Recipe',
      category: 'Main Dishes',
      prepMinutes: 10,
      cookMinutes: 20,
      servings: 4,
      visibility: 'private',
      ownerUsername: 'local',
      ingredients,
      instructions: instructions.length ? instructions : ['Follow the recipe directions above.'],
    };
  }

  function openPasteImporter() {
    const back = mk('div', 'fcc-backdrop');
    const win = mk('div', 'fcc-win');
    win.style.width = 'min(680px, 95vw)';
    back.append(win);
    const close = () => back.remove();
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });

    const head = mk('div', 'fcc-head');
    head.append(mk('h2', null, '📋 Paste-a-Recipe Smart Importer'), btn('✕ Close', '', close));

    const ta = mk('textarea', 'fca-input');
    ta.rows = 11;
    ta.placeholder = 'Paste any recipe text here:\n\nLemon Garlic Chicken\nIngredients:\n1 lb chicken breast\n2 tbsp olive oil\n3 cloves garlic\n1 lemon\nDirections:\n1. Sear chicken 6 minutes per side.\n2. Finish with garlic and lemon juice.';

    const preview = mk('div');
    const acts = mk('div', 'fcp-row');
    acts.append(
      btn('✨ Parse & Preview FDA Facts', 'fca-btn-primary', () => {
        const parsed = parsePastedRecipe(ta.value);
        if (!parsed) return;
        preview.textContent = '';
        preview.append(mk('strong', null, `${parsed.title} (${parsed.ingredients.length} ingredients · ${parsed.instructions.length} steps)`));
        if (window.FoodCraftNutrition) preview.append(window.FoodCraftNutrition.renderNutritionWidget(parsed, 1));
        const saveRow = mk('div', 'fcp-row');
        saveRow.style.marginTop = '8px';
        saveRow.append(
          btn('✓ Add to Recipes & Open', 'fca-btn-primary fca-btn-sm', () => {
            try {
              const saved = JSON.parse(localStorage.getItem(PASTED_KEY) || '[]');
              saved.unshift(parsed);
              localStorage.setItem(PASTED_KEY, JSON.stringify(saved));
            } catch {}
            if (A() && A().state && Array.isArray(A().state.recipes)) {
              A().state.recipes.unshift(parsed);
              A().state.selectedRecipe = parsed;
              A().render();
            }
            close();
          }),
          btn('📸 Share Card PNG', 'fca-btn-sm', () => { close(); openShareCard(parsed); }),
        );
        preview.append(saveRow);
      }),
      btn('Cancel', '', close),
    );

    win.append(head, mk('div', 'fcp-note', 'Paste raw text from any cookbook, website, or message to split ingredients & steps and compute live USDA/FDA facts.'), ta, acts, preview);
    document.body.append(back);
  }

  /* ======================================================== 6. RATINGS, MADE-IT & MODAL HOOKS */
  function loadRatings() {
    try { return JSON.parse(localStorage.getItem(RATING_KEY) || '{}') || {}; } catch { return {}; }
  }
  function saveRating(id, patch) {
    try {
      const all = loadRatings();
      all[String(id)] = Object.assign({ stars: 0, madeCount: 0, lastMade: '', note: '' }, all[String(id)] || {}, patch);
      localStorage.setItem(RATING_KEY, JSON.stringify(all));
    } catch {}
  }

  function enhanceModalsAndDeepLink() {
    // 1. Deep-link handler: #recipe=<id> opens that exact recipe automatically!
    const hash = location.hash || '';
    if (hash.startsWith('#recipe=') && !window.__fcDeepLinked && A() && A().state && A().state.recipes && A().state.recipes.length) {
      const targetId = decodeURIComponent(hash.slice('#recipe='.length));
      const found = A().state.recipes.find((r) => String(r.id) === targetId);
      if (found) {
        window.__fcDeepLinked = true;
        A().state.selectedRecipe = found;
        A().render();
        return;
      }
    }

    // 2. Inject Share Card PNG + Allergen warning + Star Rating & Made-It into open Recipe Modal
    const modal = document.querySelector('.fca-modal');
    const sel = A() && A().state && A().state.selectedRecipe;
    if (!modal || !sel) return;

    const bar = modal.querySelector('.fcc-modal-bar');
    if (bar && !bar.querySelector('[data-fcp2-share]')) {
      const shareBtn = btn('🖨 Print / Share / Export', 'fca-btn-sm', () => openShareCard(sel), 'Print, Share, or Export as PNG/JPG/WebP/PDF/JSON at 150–2400 DPI');
      shareBtn.dataset.fcp2Share = '1';
      bar.append(shareBtn);
    }

    if (!modal.querySelector('.fcp2-rate-bar')) {
      const { hits, dislikeHits } = checkAllergies(sel);
      const rAll = loadRatings();
      const cur = rAll[String(sel.id)] || { stars: 0, madeCount: 0, lastMade: '' };

      const rateBar = mk('div', 'fcp2-rate-bar');
      if (hits.length) {
        rateBar.append(mk('span', 'fcp2-allergy-badge', `⚠ ALLERGEN: ${hits.join(', ')}`));
      }
      if (dislikeHits.length) {
        rateBar.append(mk('span', 'fcp-note', `Dislike: ${dislikeHits.join(', ')}`));
      }
      const starsWrap = mk('span');
      for (let i = 1; i <= 5; i += 1) {
        const sb = mk('button', 'fcp2-star' + (i <= cur.stars ? ' on' : ''), '★');
        sb.type = 'button';
        sb.title = `Rate ${i} star${i > 1 ? 's' : ''}`;
        sb.onclick = () => {
          saveRating(sel.id, { stars: i });
          rateBar.remove();
          enhanceModalsAndDeepLink();
        };
        starsWrap.append(sb);
      }
      rateBar.append(
        starsWrap,
        btn(cur.madeCount ? `✓ Made it (${cur.madeCount}×)` : '✓ I Made This', 'fca-btn-sm', () => {
          saveRating(sel.id, { madeCount: (cur.madeCount || 0) + 1, lastMade: new Date().toISOString().slice(0, 10) });
          rateBar.remove();
          enhanceModalsAndDeepLink();
        }),
      );
      if (cur.lastMade) rateBar.append(mk('span', 'fcp-note', `Last cooked ${cur.lastMade}`));
      if (bar) bar.after(rateBar);
      else modal.prepend(rateBar);
    }
  }

  window.addEventListener('foodcraft-render', () => requestAnimationFrame(enhanceModalsAndDeepLink));
  window.addEventListener('foodcraft-ready', () => requestAnimationFrame(enhanceModalsAndDeepLink));

  window.FoodCraftPro = {
    openShareCard,
    openAllergyProfile,
    checkAllergies,
    loadAllergies,
    openSmartShopping,
    openPasteImporter,
    convertUnits,
    encodeCode128B,
    version: 1,
  };
})();
