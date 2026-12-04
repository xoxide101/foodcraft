# FoodCraft in the Craft apps

FoodCraft is the user's own app (MIT, xoxide101; built with Google AI Studio): a self-hosted recipe archive (RecipeNLG, about 2.2 million recipes) with Remix Studio and Lifestyle Ideas. On .8 it runs as the zero-build PHP version (foodcraft-app.js + api.php + MariaDB); the React/Node version (src/, server.ts) is its other build. One thing is added
round it, and nothing inside FoodCraft is changed: the Craft bar along the top (Log in / Log out, Open from My files, Save to
My files, Save to this computer) and the apps bar at the left.

- Mode: **page**. A web page, not a canvas app: the Craft bar (login) and the apps bar sit above and beside it; nothing is caught or dropped. Open and save show once the page offers window.CraftPage { open(name, blob), save() }.
- This folder holds only what is ours: `index.html` (the server's page plus the Craft bar's script tags),
  `index.orig.html` (the server's page as it was), `js/` (copies of AccountCraft's files) and these notes. FoodCraft's own files
  stay on the server; the deploy only adds and updates files.
- After a new FoodCraft release is put on the server: `python C:\Users\raver\craft-deploy\artcraft-wrap.py foodcraft`, then the
  deploy. The script starts again from the server's new page.
- For scripts and helpers: `window.CraftHostBar` (files, open, save, close, state, api).
