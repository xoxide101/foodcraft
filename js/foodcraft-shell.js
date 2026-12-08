/* FoodCraft in the Craft suite: the shared title bar, ribbon and status bar (the same parts as the other Craft apps),
   in place of FoodCraft's own top bar and side menu. FoodCraft itself (foodcraft-app.js) draws the page below;
   this file only drives it through window.FoodCraftApp. Everything here runs in the browser. */
(function () {
  'use strict';
  window.FoodCraftShell = !!(window.CraftRibbon && window.CraftTitlebar);         // foodcraft-app.js leaves out its own top bar and side menu when this is set
  const KEY = 'foodcraft';
  const $ = (s) => document.querySelector(s);
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  const LOGO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11h16v2a7 7 0 0 1-7 7h-2a7 7 0 0 1-7-7Z" fill="currentColor" fill-opacity=".25"/><path d="M2 11h20M9 4c0 1.5 1 1.5 1 3M13 4c0 1.5 1 1.5 1 3"/></svg>';
  const I = Object.assign({}, window.CraftIcons || {}, {
    book: '<path d="M4 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4Z" class="fill"/><path d="M20 4h-6a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h7Z"/>',
    plus: '<circle cx="12" cy="12" r="9" class="fill"/><path d="M12 8v8M8 12h8"/>',
    sparkle: '<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" class="fill"/><path d="M19 3v4M17 5h4"/>',
    bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z" class="fill"/>',
    shelf: '<path d="M4 4h16v16H4Z"/><path d="M4 10h16M4 15h16"/><rect x="6" y="6" width="3" height="4" class="fill"/><rect x="11" y="11.5" width="4" height="3.5" class="fill"/>',
    tag: '<path d="M3 12V4h8l10 10-8 8Z" class="fill"/><circle cx="7.5" cy="8" r="1.5"/>',
    cards: '<rect x="3" y="4" width="8" height="7" rx="1.5" class="fill"/><rect x="13" y="4" width="8" height="7" rx="1.5"/><rect x="3" y="13" width="8" height="7" rx="1.5"/><rect x="13" y="13" width="8" height="7" rx="1.5" class="fill"/>',
    split: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M10 4v16"/><path d="M5 8h3M5 12h3M5 16h3" /><rect x="12" y="7" width="7" height="10" rx="1" class="fill"/>',
    chart: '<path d="M4 20h16"/><rect x="5" y="11" width="3" height="7" class="fill"/><rect x="10.5" y="6" width="3" height="12" class="fill"/><rect x="16" y="13" width="3" height="5"/>',
    bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7Z" class="fill"/>',
    pulse: '<path d="M3 12h4l2-5 4 10 2-5h6"/>',
    key: '<circle cx="8" cy="15" r="4" class="fill"/><path d="m11 12 9-9M16 7l3 3M14 9l2 2"/>',
    leaf: '<path d="M5 19C5 10 10 5 20 4c-1 10-6 15-15 15Z" class="fill"/><path d="M5 19 13 11"/>',
    sun: '<circle cx="12" cy="12" r="4" class="fill"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  });

  const PAGES = { explorer: 'Recipes', remix: 'Change a recipe', ideas: 'What can I make?', collections: 'Collections',
    taxonomy: 'Categories & tags', cardtpl: 'Card templates', storage: 'Import & database', setup: 'Setup & AI', debug: 'Health & logs' };

  const A = () => window.FoodCraftApp;
  const S = () => (A() ? A().state : {});
  const isOwner = () => !!(S().user && S().user.role === 'owner');
  const go = (id, sub) => { if (A()) A().goTab(id, sub); };
  // Manage is always on the ribbon; each button first makes sure FoodCraft knows you are the owner. The quick login check
  // (/api/auth/status, the Craft login is sent along) answers in milliseconds, even while the recipes are still loading.
  const toast = (m) => { if (A() && A().showToast) A().showToast(m); };
  const owner = (run) => async () => {
    if (isOwner()) return run();
    const craftUser = window.CraftAccount && CraftAccount.user && CraftAccount.user();
    if (!craftUser) { toast('Manage is for the owner: log in first.'); if (window.CraftAccount && CraftAccount.loginDialog) CraftAccount.loginDialog(); return; }
    try {
      const r = await A().api('/api/auth/status');
      if (r && r.user) { S().user = r.user; drawStatus(); }
      if (isOwner()) return run();
      toast('Manage is for the owner. You are signed in as ' + ((r && r.user && (r.user.displayName || r.user.username)) || craftUser.name || 'someone else') + '.');
    } catch (e) { toast('Could not check who you are: ' + e.message); }
  };
  const view = (m) => { if (A()) { if (S().activeTab !== 'explorer') A().goTab('explorer'); A().setView(m); } };
  const findBox = () => { go('explorer'); setTimeout(() => { const i = document.getElementById('fca-search-input'); if (i) { i.focus(); i.select(); } }, 30); };
  const Bt = (label, icon, run, o = {}) => ({ label, icon, run, ...o });

  // FoodCraft's own colours feed the shared parts, so the ribbon follows its light and dark.
  const css = mk('style'); css.id = 'foodcraft-shell-css';
  css.textContent = `
    :root{--panel:var(--fc-chrome,#efece4);--panel-2:var(--fc-subtle,#f1ede4);--line:var(--fc-edge,#dfd8ca);--fg:var(--fc-ink,#1c1917);--muted:var(--fc-muted,#5e584f);--accent:var(--fc-accent,#1f6f54);--accent-ink:#fff}
    html.fc-shell,html.fc-shell body{height:100%;overflow:hidden}
    html.fc-shell body{display:flex;flex-direction:column}
    #fc-top{flex:0 0 auto}
    html.fc-shell #root{flex:1 1 auto;min-height:0;overflow:hidden}
    html.fc-shell .fca-shell{height:100%}
    footer.statusbar.fc-status{flex:0 0 auto;display:flex;align-items:center;gap:14px;padding:3px 12px;min-height:24px;font:12px/1.3 "Segoe UI",system-ui,sans-serif;background:var(--fc-chrome,#efece4);color:var(--fc-muted,#5e584f);border-top:1px solid var(--fc-edge,#dfd8ca);white-space:nowrap}
    footer.statusbar.fc-status .grow{flex:1}
    footer.statusbar.fc-status button{font:inherit;color:inherit;background:none;border:0;padding:1px 6px;border-radius:4px;cursor:pointer}
    footer.statusbar.fc-status button:hover{background:var(--fc-hover,#e8e2d5)}
    footer.statusbar.fc-status .ok{color:var(--fc-accent-text,#1b654c)}
    footer.statusbar.fc-status .fc-zoom{display:inline-flex;align-items:center;gap:4px}
    footer.statusbar.fc-status .fc-zoom input{width:76px;accent-color:var(--fc-accent,#1f6f54);cursor:pointer}
    .ctb-mega{gap:16px!important;grid-auto-columns:minmax(220px,max-content)!important}
    .ctb-mega>div{min-width:220px}
    @media print{#fc-top,footer.statusbar.fc-status{display:none!important}}`;
  document.head.append(css);

  let ribbon = null, tb = null, status = null, built = false;

  function themeBtn() {
    const b = mk('button', 'theme-btn'); b.type = 'button';
    const set = () => { const dark = document.documentElement.classList.contains('dark'); b.textContent = dark ? '☀' : '☾'; b.title = dark ? 'Light' : 'Dark'; };
    b.onclick = () => { if (A()) A().toggleTheme(); set(); };
    set(); return b;
  }

  function buildStatus() {
    status = mk('footer', 'statusbar fc-status'); status.setAttribute('role', 'status');
    document.body.append(status);
    drawStatus();
  }
  function drawStatus() {
    if (!status || !A()) return;
    const s = S(), st = s.storageStatus;
    const seen = st ? Number(st.accessibleRecipes || 0) : Number(s.total || 0);
    const all = st ? Number(st.totalRecipes || 0) : seen;
    status.textContent = '';
    status.append(mk('span', null, PAGES[s.activeTab] || 'FoodCraft'));
    status.append(mk('span', null, seen.toLocaleString() + ' recipes' + (all > seen ? ' you can see (' + all.toLocaleString() + ' on the server)' : '')));
    status.append(mk('span', null, s.user ? 'Signed in: ' + (s.user.displayName || s.user.username) : 'Guest'));
    status.append(mk('span', 'grow'));
    if (window.CraftDbStatus) {   // the shared database light: every database, alive / unconfigured / down, preferred, in use, activity
      status.append(CraftDbStatus.mount(null, { app: 'FoodCraft', isOwner, request: (path, method, body) => A().api('/' + path, { method, body: method === 'GET' ? undefined : body }) }));
    }
    const turbo = s.turboStatus ? Number(s.turboStatus.droppedIndexCount || 0) : 0;
    if (turbo > 0 || (s.turboStatus && s.turboStatus.leftoverNote)) { const t = mk('button', null, turbo > 0 ? '⚡ Turbo on: ' + turbo + ' indexes set aside' : '⚡ Turbo note left over'); t.title = 'Open the Turbo switch'; t.onclick = owner(() => go('storage', 'turbo')); status.append(t); }
    // Shared Craft Zoom Slider (75% - 140%)
    const zWrap = mk('span', 'fc-zoom');
    const savedZ = Math.max(75, Math.min(140, Number(localStorage.getItem('foodcraft.zoom') || 100) || 100));
    const applyZ = (v) => {
      const pct = Math.max(75, Math.min(140, Math.round(Number(v) || 100)));
      const rootEl = document.getElementById('root');
      if (rootEl) rootEl.style.zoom = pct === 100 ? '' : pct + '%';
      try { localStorage.setItem('foodcraft.zoom', String(pct)); } catch {}
      zSlider.value = String(pct);
      zPct.textContent = pct + '%';
    };
    const zOut = mk('button', null, '−'); zOut.type = 'button'; zOut.title = 'Zoom out'; zOut.onclick = () => applyZ(Number(zSlider.value) - 10);
    const zSlider = mk('input'); zSlider.type = 'range'; zSlider.min = '75'; zSlider.max = '140'; zSlider.step = '5'; zSlider.value = String(savedZ); zSlider.setAttribute('aria-label', 'Zoom'); zSlider.oninput = (e) => applyZ(e.target.value);
    const zIn = mk('button', null, '+'); zIn.type = 'button'; zIn.title = 'Zoom in'; zIn.onclick = () => applyZ(Number(zSlider.value) + 10);
    const zPct = mk('button', null, savedZ + '%'); zPct.type = 'button'; zPct.title = 'Reset zoom to 100%'; zPct.onclick = () => applyZ(100);
    zWrap.append(zOut, zSlider, zIn, zPct);
    status.append(zWrap);
    if (savedZ !== 100) { const rootEl = document.getElementById('root'); if (rootEl) rootEl.style.zoom = savedZ + '%'; }
  }

  function build() {
    if (built || !window.CraftRibbon || !window.CraftTitlebar) return;
    built = true;
    document.documentElement.classList.add('fc-shell');
    const top = mk('div'); top.id = 'fc-top';
    document.body.prepend(top);

    ribbon = window.CraftRibbon({ mount: top, storageKey: KEY, tabs: [
      { id: 'home', label: 'Home', hue: '#1f6f54', groups: [
        ['Recipes', [
          Bt('All recipes', I.book, () => go('explorer'), { big: true, title: 'Browse and search every recipe you can see' }),
          { col: [
            Bt('New recipe', I.plus, () => A() && A().addRecipe(), { title: 'Write your own recipe', disabled: () => !S().user }),
            Bt('Paste recipe', I.import, () => window.FoodCraftPro && FoodCraftPro.openPasteImporter(), { title: 'Paste any raw recipe text to parse ingredients, steps & FDA facts' }),
            Bt('Collections', I.folder, () => go('collections'), { title: 'Your cookbooks and lists, and who may see them' }),
          ] },
        ]],
        ['Find & View', [
          Bt('Search', I.search, findBox, { big: true, key: 'Ctrl+F', title: 'Search titles, ingredients and tags' }),
          { col: [
            Bt('Cards', I.cards, () => view('cards'), { pressed: () => S().activeTab === 'explorer' && S().viewMode === 'cards' }),
            Bt('Preview', I.split, () => view('preview'), { pressed: () => S().activeTab === 'explorer' && S().viewMode === 'preview' }),
            Bt('List', I.list, () => view('list'), { pressed: () => S().activeTab === 'explorer' && S().viewMode === 'list' }),
          ] },
        ]],
        ['Quick Kitchen', [
          Bt('What can I make?', I.bulb, () => { if (A()) A().state.ideasClassic = false; go('ideas'); }, { big: true, key: 'Alt+W', title: 'Recipes from what you have, sorted by how little is missing' }),
          { col: [
            Bt('Continuous scan', I.bolt, () => window.open('./scan.html', '_blank'), { title: 'Open full-screen Continuous Pantry Scanner for USB barcode scanners (auto-CR) and phone cameras' }),
            Bt('Scan & snap', I.search, () => window.FoodCraftScanner && FoodCraftScanner.openScanner('photo'), { title: 'Snap a photo, scan phone UPC barcodes, or parse grocery receipts' }),
            Bt('Shopping list', I.checklist, () => window.FoodCraftPro ? FoodCraftPro.openSmartShopping() : (window.FoodCraftPantry && FoodCraftPantry.showShopping()), { title: 'Aisle-grouped shopping list with cost estimate & MoneyCraft link' }),
          ] },
        ]],
      ] },
      { id: 'cook', label: 'Cook', hue: '#c2410c', groups: [
        ['Kitchen', [
          Bt('Cook mode', I.sparkle, () => window.FoodCraftCook && FoodCraftCook.openCookMode(S().selectedRecipe), { big: true, key: 'Alt+C', title: 'Step-by-step Cook Mode with live servings scaler, US/Metric toggle, and auto-detected timers' }),
          { col: [
            Bt('Meal plan', I.shelf, () => window.FoodCraftCook && FoodCraftCook.openMealPlan(), { title: 'Plan Mon–Sun meals and build a combined shopping list' }),
            Bt('Share card', I.cards, () => window.FoodCraftPro && FoodCraftPro.openShareCard(S().selectedRecipe), { title: 'Create Front + Back 3×5 recipe card PNG with scannable QR code & recipe URL' }),
            Bt('Cookbook PDF', I.book, () => window.FoodCraftPrimary && FoodCraftPrimary.openCookbookMaker(), { title: 'Generate a printable Family Cookbook with Cover, TOC & FDA facts' }),
          ] },
        ]],
        ['Pantry & Scan', [
          Bt('What can I make?', I.bulb, () => { if (A()) A().state.ideasClassic = false; go('ideas'); }, { big: true, key: 'Alt+W', title: 'Recipes from what you have, sorted by how little is missing' }),
          { col: [
            Bt('Continuous scan', I.bolt, () => window.open('./scan.html', '_blank'), { title: 'Dedicated full-screen Continuous Pantry Scanner for handheld USB barcode scanners (auto-CR) & phones' }),
            Bt('Scan & snap', I.search, () => window.FoodCraftScanner && FoodCraftScanner.openScanner('photo'), { title: 'Snap a photo (local Ollama vision + offline tap), scan UPCs, or parse grocery receipts' }),
            Bt('Use it up', I.pulse, () => window.FoodCraftPrimary && FoodCraftPrimary.openFridgeTracker(), { title: 'Track fridge items expiring soon and find recipes to use them first' }),
          ] },
        ]],
        ['List & Intake', [
          Bt('Shopping list', I.checklist, () => window.FoodCraftPro ? FoodCraftPro.openSmartShopping() : (window.FoodCraftPantry && FoodCraftPantry.showShopping()), { big: true, key: 'Alt+B', title: 'Aisle-grouped shopping list with cost estimate & MoneyCraft link' }),
          { col: [
            Bt('Paste recipe', I.plus, () => window.FoodCraftPro && FoodCraftPro.openPasteImporter(), { title: 'Paste any raw recipe text to parse ingredients, steps & FDA facts' }),
            Bt('Nutrition / FDA', I.chart, () => window.FoodCraftNutrition && FoodCraftNutrition.openUsdaManager(), { title: 'Browse local USDA/FDA nutrition database or import USDA CSV/JSON' }),
            Bt('MoneyCraft', I.folder, () => window.open('/craft/moneycraft/', '_blank'), { title: 'Open MoneyCraft grocery budget & transactions' }),
          ] },
        ]],
        ['Diet & Modify', [
          Bt('Smart modify', I.sparkle, () => window.FoodCraftModifier && FoodCraftModifier.openModifier(S().selectedRecipe), { big: true, key: 'Alt+M', title: 'Intelligently modify any recipe: Add Protein, Dairy-Free, Gluten-Free, Low-Carb, Low-Sodium, Vegan…' }),
          { col: [
            Bt('Make it fit', I.leaf, () => window.FoodCraftDiet && FoodCraftDiet.open(S().selectedRecipe), { title: 'Make the open recipe vegan, vegetarian, gluten-free…' }),
            Bt('My diet', I.person, () => window.FoodCraftDiet && FoodCraftDiet.open(S().selectedRecipe || (S().recipes || [])[0]), { title: 'Choose how you eat: every recipe card shows if it fits' }),
            Bt('Allergies', I.key, () => window.FoodCraftPro && FoodCraftPro.openAllergyProfile(), { title: 'Set household hard allergies & dislikes' }),
          ] },
          Bt('AI Remix', I.sparkle, () => go('remix'), { big: true, title: 'Adapt a recipe with the AI, or mix two recipes' }),
        ]],
      ] },
      { id: 'manage', label: 'Manage', hue: '#6d28d9', groups: [
        ['Catalog', [
          Bt('Speed up', I.bolt, owner(() => window.FoodCraftPantry && FoodCraftPantry.openSpeed()), { big: true, title: 'Sort columns, indexes and the ingredient index: faster pages and What can I make?' }),
          { col: [
            Bt('Categories & tags', I.tag, owner(() => go('taxonomy'))),
            Bt('Card templates', I.cards, owner(() => go('cardtpl')), { title: 'Customize index card looks' }),
            Bt('Older accounts', I.key, () => A() && A().openAuthModal('login'), { title: 'FoodCraft’s own sign-in from before the Craft account' }),
          ] },
        ]],
        ['Database', [
          { col: [Bt('Import recipes', I.import, owner(() => go('storage', 'import'))), Bt('Statistics', I.chart, owner(() => go('storage', 'stats'))), Bt('Turbo & indexes', I.bolt, owner(() => go('storage', 'turbo')))] },
          { col: [Bt('Record test', I.check, owner(() => go('storage', 'testing'))), Bt('Tidy & sort', I.clear, owner(() => go('storage', 'cleanup'))), Bt('Config & scripts', I.code, owner(() => go('storage', 'deploy')))] },
        ]],
        ['System', [
          Bt('Setup & AI', I.gear, owner(() => go('setup')), { big: true, title: 'Owner, people and the local AI (browser first, then your own llama.cpp or Ollama)' }),
          { col: [
            Bt('Health & logs', I.pulse, owner(() => go('debug'))),
            Bt('Craft Suite', I.folder, () => { window.location.href = '/craft/'; }, { title: 'Return to Craft Suite Home' }),
            Bt('Print view', I.cards, () => window.print(), { title: 'Print the current FoodCraft view' }),
          ] },
        ]],
      ] },
    ] });

    tb = window.CraftTitlebar({ appName: 'FoodCraft', storageKey: KEY, colors: ['#1f6f54', '#14513c'], mount: top, logo: LOGO, ribbon,
      toast: (m) => A() && A().showToast(m),
      menus: () => [
        ['File', [
          { label: 'New recipe…', key: 'Alt+N', disabled: () => !S().user, run: () => A() && A().addRecipe() },
          { label: 'Paste a recipe…', key: 'Alt+P', run: () => window.FoodCraftPro && FoodCraftPro.openPasteImporter() },
          { label: 'Import recipes…', disabled: () => !isOwner(), run: () => go('storage', 'import') },
          '-',
          { heading: 'Scan & Intake' },
          { label: 'Continuous Scanner…', key: 'Alt+S', run: () => window.open('./scan.html', '_blank') },
          { label: 'Snap Photo / Receipt…', key: 'Alt+I', run: () => window.FoodCraftScanner && FoodCraftScanner.openScanner('photo') },
          '-',
          { heading: 'Share & Print' },
          { label: 'Share 3×5 Card + QR…', run: () => window.FoodCraftPro && FoodCraftPro.openShareCard(S().selectedRecipe) },
          { label: 'Family Cookbook PDF…', run: () => window.FoodCraftPrimary && FoodCraftPrimary.openCookbookMaker() },
          { label: 'Print current view', key: 'Ctrl+P', run: () => window.print() },
          '-',
          { heading: 'Craft Suite' },
          { label: 'Craft Suite Home', run: () => { window.location.href = '/craft/'; } },
          { label: 'Open MoneyCraft', run: () => window.open('/craft/moneycraft/', '_blank') },
        ]],
        ['Kitchen', [
          { label: 'What can I make?', key: 'Alt+W', run: () => { if (A()) A().state.ideasClassic = false; go('ideas'); } },
          { label: 'Cook Mode', key: 'Alt+C', run: () => window.FoodCraftCook && FoodCraftCook.openCookMode(S().selectedRecipe) },
          { label: 'Smart Modifier…', key: 'Alt+M', run: () => window.FoodCraftModifier && FoodCraftModifier.openModifier(S().selectedRecipe) },
          { label: 'Weekly Meal Plan…', key: 'Alt+L', run: () => window.FoodCraftCook && FoodCraftCook.openMealPlan() },
          '-',
          { label: 'Smart Shopping List…', key: 'Alt+B', run: () => window.FoodCraftPro ? FoodCraftPro.openSmartShopping() : (window.FoodCraftPantry && FoodCraftPantry.showShopping()) },
          { label: 'Fridge Expiry…', key: 'Alt+E', run: () => window.FoodCraftPrimary && FoodCraftPrimary.openFridgeTracker() },
          { label: 'USDA / FDA Nutrition…', run: () => window.FoodCraftNutrition && FoodCraftNutrition.openUsdaManager() },
          '-',
          { label: 'My Diet Preferences…', run: () => window.FoodCraftDiet && FoodCraftDiet.open(S().selectedRecipe || (S().recipes || [])[0]) },
          { label: 'Allergies & Dislikes…', run: () => window.FoodCraftPro && FoodCraftPro.openAllergyProfile() },
        ]],
        ['View', [
          { label: 'Cards', checked: () => S().activeTab === 'explorer' && S().viewMode === 'cards', run: () => view('cards') },
          { label: 'Preview', checked: () => S().activeTab === 'explorer' && S().viewMode === 'preview', run: () => view('preview') },
          { label: 'List', checked: () => S().activeTab === 'explorer' && S().viewMode === 'list', run: () => view('list') },
          '-',
          { label: 'Search recipes', key: 'Ctrl+F', run: findBox },
          { label: 'Light or dark theme', key: 'Alt+T', run: () => A() && A().toggleTheme() },
        ]],
        ['Go', Object.entries(PAGES).filter(([id]) => isOwner() || ['explorer', 'remix', 'ideas', 'collections'].includes(id)).map(([id, label]) => ({ label, checked: () => S().activeTab === id, run: () => go(id) }))],
      ],
      quick: [
        { icon: 'search', title: 'Search recipes', key: 'Ctrl+F', run: findBox },
        { icon: I.bolt, title: 'Continuous Pantry Scanner (USB / Phone)', key: 'Alt+S', run: () => window.open('./scan.html', '_blank') },
        { icon: I.bulb, title: 'What can I make?', key: 'Alt+W', run: () => { if (A()) A().state.ideasClassic = false; go('ideas'); } },
        { icon: 'checklist', title: 'Smart Shopping List', key: 'Alt+B', run: () => window.FoodCraftPro ? FoodCraftPro.openSmartShopping() : (window.FoodCraftPantry && FoodCraftPantry.showShopping()) },
      ],
      getTitle: () => PAGES[S().activeTab] || 'FoodCraft',
      getStatus: () => ({ text: S().loading ? 'Connecting…' : '' }),
      getInfo: () => [],
      rightEls: [themeBtn(), window.CraftAccount && CraftAccount.button ? CraftAccount.button() : null].filter(Boolean) });
    top.prepend(tb.el); top.append(ribbon.el);
    buildStatus();
    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f' && S().activeTab === 'explorer') { e.preventDefault(); findBox(); return; }
      if (typing || !e.altKey || e.ctrlKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      if (k === 's') { e.preventDefault(); window.open('./scan.html', '_blank'); }
      else if (k === 'i') { e.preventDefault(); window.FoodCraftScanner && FoodCraftScanner.openScanner('photo'); }
      else if (k === 'w') { e.preventDefault(); if (A()) A().state.ideasClassic = false; go('ideas'); }
      else if (k === 'c') { e.preventDefault(); window.FoodCraftCook && FoodCraftCook.openCookMode(S().selectedRecipe); }
      else if (k === 'm') { e.preventDefault(); window.FoodCraftModifier && FoodCraftModifier.openModifier(S().selectedRecipe); }
      else if (k === 'l') { e.preventDefault(); window.FoodCraftCook && FoodCraftCook.openMealPlan(); }
      else if (k === 'b') { e.preventDefault(); window.FoodCraftPro ? FoodCraftPro.openSmartShopping() : (window.FoodCraftPantry && FoodCraftPantry.showShopping()); }
      else if (k === 'e') { e.preventDefault(); window.FoodCraftPrimary && FoodCraftPrimary.openFridgeTracker(); }
      else if (k === 'p') { e.preventDefault(); window.FoodCraftPro && FoodCraftPro.openPasteImporter(); }
      else if (k === 'n' && S().user) { e.preventDefault(); A() && A().addRecipe(); }
      else if (k === 't') { e.preventDefault(); A() && A().toggleTheme(); }
    });
    if (A()) A().render();
  }

  window.addEventListener('foodcraft-ready', build);
  window.addEventListener('foodcraft-render', () => { if (!built) build(); drawStatus(); if (ribbon) ribbon.refresh(); });
  if (A()) build();
})();
