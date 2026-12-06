# FoodCraft revamp: plan

Started 2026-12-04. The goal is for FoodCraft to look, work and feel like the other Craft apps, then to grow it into a
cooking helper: suggestions from your pantry and diet, recipes changed to fit a diet, and meal plans.

## Rule: browser first, local only (user, 2026-12-04)

- **Everything that thinks runs in the browser first.** This covers the diet rules, swaps, pantry scoring, the plan
  filler and the shopping-list merge. All of it is plain JavaScript in the page and works without any AI.
- **AI order:** in the browser (WebGPU, via `craft-ai-run.js` and its browser model), then the person's own llama.cpp
  or Ollama on their machine or LAN. There are no cloud AIs. AI is always optional: it polishes wording but never
  decides.
- **The server is only storage and search:** the user's own .8 (PHP + MariaDB). It finds candidate recipes and keeps
  what you save, but does no thinking that the browser can do.
- Nothing leaves the home network: no outside services at run time. Nutrition data (USDA) is downloaded once and
  stored locally.

## 1. To apply or change (the Craft look and feel)

Today FoodCraft is a "page" app: it has its own top bar and side menu, with the Craft bar laid over the top. It should
become a native Craft app built on the same shared parts as ContactsCraft, ICalCraft and ShiftCraft.

- [ ] **Title bar** (`craft-titlebar.js`): logo menu, quick buttons, command search (Alt+Q), light/dark at the top
      right, help. This replaces `fca-topbar`, including its "☀ Light" / "Sign In" buttons and the long count badge.
- [ ] **Ribbon** instead of the left menu. Tabs:
      - **File:** Backstage with New recipe, Open, Save to My files, Print, Export, Import.
      - **Home:** search, A–Z, Cards / Preview / List, filters, sort.
      - **Cook:** Remix, Make it fit (diet), Scale, Units.
      - **Pantry**
      - **Plan:** meal plan and shopping list.
      - **Collections**
      - **Manage:** Categories & tags, Import & SQL, Setup & AI, Debug, shown to owner and admins only.
- [ ] **Status bar** at the bottom: recipes visible / on the server, the database state ("● MariaDB" moves here from
      the top), and the zoom slider like the other apps.
- [ ] **Login**: only the Craft account. The title bar shows your name. FoodCraft's own sign-in and the claim-owner box
      move under Manage › Older accounts.
- [ ] **Apps bar** from `craft-rail.js` directly, not through the page wrapper. That also drops the extra wrapper scripts.
- [ ] **Panels on the right** use `CraftSideTabs`, so a recipe opens beside the list and you don't need a pop-up to
      read it. Phone sizes get the same fit as the other apps (folded rail, ‹ › status bar).
- [ ] **Words**: plain, short labels. "Remix Studio" becomes "Change a recipe" and "Lifestyle Ideas" becomes
      "What can I make?". Recipe text gets the Craft spell check and thesaurus (LibraryCraft).
- [ ] **Colours and fonts** from `craft-colors.js` and the shared theme, so FoodCraft no longer has its own palette.
      Its cards look like ContactsCraft's.
- [ ] **Your settings** (diet, pantry, units, last view) saved in the account (`data/foodcraft/…`), in the backup
      format from CRAFT-DATA.md.
- [ ] **Show each recipe once.** The list shows the same recipe several times (for example "15-Minute Gochujang Turkey"
      appears 4 times on the first page). Group by `title_hash` + `ingredient_hash` and offer "Remove copies" under Manage.
- [ ] **Owner-only pages leave the everyday view:** Turbo, schema, CLI importer, deploy scripts and AI tests sit under
      Manage.
- [ ] **Keep both builds working.** The `/src/main.tsx` line stays for the AI Studio / Vite route, and the PHP build
      is the Craft one.

## 2. To add: what you asked for

### What can I make? (from your pantry and diet): first version built 2026-12-04
- [ ] **My pantry**: a list you type in or pick from (with LibraryCraft spelling and plurals). It can later be filled
      by barcode scan (BarcodeCraft) and InventoryCraft.
- [ ] **Search the real 2.2 million recipes.** Today the no-AI answer is a fixed template with your pantry words filled
      in. The new search works like this:
      - The full-text index finds candidates.
      - Each one is scored by how much of it you can already make: "You have 7 of 9; missing: ginger, scallions".
      - Staples are ignored: salt, pepper, water, oil.
      - Sorting: can make now, missing 1–2, then the rest.
- [ ] The diet filter is applied first (below), and the time limit and cuisine work as filters.
- [ ] Each result has buttons: Add missing items to the shopping list, Make it fit my diet, Add to plan.

### Make it fit (any recipe to vegan, vegetarian or any restriction): built 2026-12-04
- [ ] **A diet rules file** (data, editable under Manage) has two parts:
      - **Ingredient classes:** meat, poultry, fish, shellfish, dairy, egg, honey, gluten, nuts, peanuts, soy, pork,
        alcohol, added sugar, high-carb…
      - **Diets as sets of forbidden classes:** vegan, vegetarian, pescatarian, dairy-free, gluten-free, keto, halal,
        kosher-style, nut-free, low-sodium…
      - Each class has ordered swaps with amounts, for example butter → olive oil (¾ the amount) or vegan butter (same).
- [ ] **Check any recipe against a diet.** Each ingredient is marked fits, can swap, or can't swap (with the reason).
      The recipe gets a badge: Fits · Fits with 3 swaps · Not a match.
- [ ] **Convert.** This makes a new custom entry:
      - The ingredients and steps are rewritten. For example, "brown the beef" becomes "brown the tempeh".
      - The new entry is linked to the original (`parent_recipe_id` and `swaps_json` already exist in the table), so
        you can see what changed and go back.
      - The AI (the Craft AI kit or Ollama) is optional. It polishes the wording and checks cook times. The rules work
        without it.
- [ ] **Restrictions stack**, for example vegetarian + gluten-free + nut-free. Allergies are hard rules, and likes or
      dislikes are soft ones ("no mushrooms").
- [ ] **Your diet profile** (per person, saved in the account; the `lifestyle_preferences_json` column is already
      there) is used everywhere: search, suggestions and the plan.
- [ ] **Household:** several people with different needs, so a dish fits everyone or shows who needs a swap.

### Meal plan
- [ ] **A week grid** (breakfast, lunch, dinner, snacks) that you fill by dragging recipes or with "Fill my week":
      - It uses your pantry first and keeps to your diet.
      - It avoids repeats and mixes cuisines.
      - It uses leftovers ("cook 6, eat twice").
- [ ] Servings per meal, scaled automatically.
- [ ] **Shopping list:** the missing ingredients for the plan, combined ("3 onions" rather than three lines), grouped
      by store aisle, with ticks. It can be sent to TodoCraft or printed.
- [ ] Meals go onto the calendar (ICalCraft feed), so the plan shows in Outlook or Google too.
- [ ] Saved plans can be reused ("Week A") and shared with the household.

## 3. To add: my suggestions

- [ ] **Nutrition per serving** from USDA FoodData Central (public domain), plus daily totals on the meal plan. The
      `nutrition_json` column is mostly empty today.
- [ ] **Scale and convert:** servings ×½…×4, cups ↔ grams, °F ↔ °C, with US/UK/metric chosen in Settings.
- [ ] **Cook mode:** big text, one step at a time, keeps the screen on, timers read from the steps ("simmer 20
      minutes" becomes a ⏱ button), and moves forward by voice or key.
- [ ] **Ingredient words** through LibraryCraft: plurals and other names ("scallion" = "green onion", "cilantro" =
      "coriander"), so pantry matching and swaps find more.
- [ ] **Your own recipes**, typed or pasted: paste a web page's recipe text, and it is split into ingredients and
      steps. A photo can be added, kept as data.
- [ ] **Ratings, notes and "made it" history**, per person ("cooked 3×, last 2026-11-20").
- [ ] **Print:** a recipe card or a cookbook (PressCraft, later BookCraft); labels for jars and freezer bags with dates
      (LabelCraft); a pantry barcode on each label (BarcodeCraft).
- [ ] **Use it up:** items that expire soon go to the top of the suggestions.
- [ ] **Budget:** an estimated cost per recipe and plan, linked to MoneyCraft later.
- [ ] **Commands for agents** (Craft principles: equal for humans and AI). For example:
      - `foodcraft.find({pantry, diet})`
      - `foodcraft.convert(id, diet)`
      - `foodcraft.plan.fill(week)`

## Order I suggest

1. The Craft look (section 1). This is the base everything else sits on.
2. The diet rules file + **Make it fit**. Pantry search and the plan both use it.
3. **What can I make?** (pantry + diet over the real recipes).
4. **Meal plan** + shopping list.
5. Nutrition, scale, cook mode and the rest of section 3.

## Speed (user, 2026-12-04: "improve performance… your decision"; "create indexes and better search methods, hash and crc")

Measured 2026-12-04 (guest): search 3.5 s, category summary 2.3 s, status 1.3 s, plain list 0.2 s.
Cause: searches were `LIKE '%word%'` over five text columns of 2.2M rows, and every request recounted totals and A–Z.

Done:
- [x] Search uses the FULLTEXT index (`+word*`) when many recipes are visible (the owner). For a guest, who sees only
      a few, the visibility index stays faster, so the old way is kept there. `?like=1` forces the old way.
- [x] Totals, A–Z counts and the category summary are cached for 10 minutes and cleared on every change
      (summary: 2.3 s → 9 ms).

Built 2026-12-04 (the owner runs it under Manage › Speed up: runs in small resumable chunks, never one huge ALTER):
- [x] `title_key` (lowercase, trimmed first 64 characters) with a full index: A–Z and title sorting straight from
      the index (today every page sorts all visible rows).
- [x] `first_letter CHAR(1)` with an index (visibility, first_letter): the A–Z bar with no function per row.
- [x] **Ingredient CRC index** `recipe_words(word_crc INT UNSIGNED, recipe_id)`: CRC32 of every normalised
      ingredient word (plural, synonyms from LibraryCraft), and `ingredient_count` per recipe. "What can I make?"
      becomes one indexed lookup: count the pantry CRCs per recipe, so "you have 7 of 9".
- [ ] Copies: group by `ingredient_hash` + `title_hash` (indexes exist) → "Remove copies" and one card per recipe.
- [ ] Turbo shows "active" since 2026-12-02 (from the RecipeNLG import): finish it under Manage.

Containers (decision): measure first; the query fixes above are the big win and cost nothing. If .8's 2 threads
are still the limit after that, move the database to a MariaDB container on one of the 16-thread VMs (.59 / .198,
on hold today) in Container Station, with three parts:
- **db:** MariaDB with a larger buffer pool (most of the 8 GB).
- **worker:** imports, index jobs and the CRC builder, so they never slow the pages.
- **serving:** stays on .8: the PHP pages, pointed at the new database.

## 2026-12-05 evening: into the Craft way (the user: the .8 FoodCraft was built before it came to Claude; clean it up for Craft)
- [ ] 1. Who you are + what you may do: AccountCraft only (one login; per-app role none/member/admin + feature switches:
      view, add, import, export, manage, speed up, AI). FoodCraft's users table = a profile link (craft_id) only.
- [ ] 2. Retrieve and view: pages read from an index ("next 24 after this one", no OFFSET walk), totals / A–Z from a
      summary table, start-up health = "is the database there?" (no COUNT of 2.2 million), admin skips the visibility check.
- [x] 3a. Both servers, one code: foodcraft.config.php (and LibraryCraft's librarycraft.server.php) is ONE file on .8 and
      .41 with a "use if": own database first, the other if it gives no MariaDB hello within 2 s (remembered 30 s).
      Both files are on update-servers' never-copy list.
- [ ] 3b. Heavy lifting on .41 (16 threads, 16 GB cache), copied to .8: MariaDB replication .41 (main) → .8 (follows).
      AccountCraft's data into MariaDB too, so logins are the same on both.
- [x] 4a. Background jobs in a container: foodcraft-worker (daemon/docker-compose.yml, alpine + php83): Speed up steps
      1-3 gently, then new recipes every 10 min; progress in data/speedup-status-<server>.json. Runs on .41 for now.
- [ ] 4b. Imports and exports become worker jobs too (the page queues, the worker does it, the page shows progress).
- [ ] 4c. window.FoodCraft command layer; the old browser setup wizard (asks for the DB password) → a Craft Health page.
      The start page now goes straight into the app when the database answers (no "Launch" click).
- [ ] 5. A look-up engine (talk first): when asked for a PDF, picture or screenshot, it knows where to look up
      definitions, settings, layouts, forms, books and other sources.

## 2026-12-06: titles, marks, record info, diet sets
- [x] **Record info on every card** (ⓘ Record info, on by default): ID, UID, CHK, T#/I#/C# hashes, source, updated, ⧉ All
      (JSON). Red chip = no title; amber chip = a made-up title.
- [x] **34 recipes had dash-only titles in the source CSV** (Recipes1M, food.com negative ids). They were named from their
      main ingredients; each is listed in `fc_title_auto` (recipe id, made from, when). The repair does the same for new ones.
- [x] **Marks don't count in sorting or search** (the user: "special chars shouldn't impact sorting… should be ignored on
      search"). ONE rule, `fc_key_sql()` / `fc_key_php()` in foodcraft-lists.php: keep letters, digits and spaces, squeeze
      spaces, lower case. "--4 Cheese Baked Ziti--" sorts under C; "?Chicken? and Grits" under C; "$100 Cake" under 0-9.
      Search goes word by word, and also matches the words glued together ("kfc" finds "K~F~C Cole Slaw").
      `fc_sortkey_upgrade()` moves an older database onto the rule (.41 done: 500,736 lines re-keyed).
- [ ] **Title marks clean-up** (how titles look, not how they sort): the user may do it by hand first. Survey on .41:
      start with a mark 866 · `--` 1,173 · `~` 248 · repeated marks 1,378 · ! inside 2,449 · ? inside 305 (some are broken
      letters, "Zh?U") · symbols `*#[]` 3,755 (contest tags like `#5FIX`) · emoji 21.
- [ ] **Reports and Sets (a subsystem; the user, 2026-12-06: "part of the reporting system and ways to create sets…
      and add them to custom sets").**
      - **Sets, three kinds**, all in one list with copyable IDs (`S-####`):
        - *Rule sets*: made from criteria (diet letters, category, cuisine, time, ingredients…). The rule parts are
          lines in a small table (`fc_set_rule`: set, field, test, value), never a text list; the members are worked out.
        - *Hand sets*: recipes added one by one, or many at once from a search, a slice of a chart or a selection
          (`fc_set_recipe`: set, recipe, added by, when).
        - *Mixed*: a rule plus hand-added and hand-removed recipes (exceptions by hand).
        - A recipe can be in any number of sets (Collections stay as they are: one per recipe, for sharing).
        - Sets can be combined into new sets: and / or / but not.
      - **Diet sets, the built-in rule sets: one number for every combination of the 13 diet letters.** Each letter is one
        bit; a recipe's set is the sum, 0–8191, so every combination has its own number and reads back into its letters.

        | Bit | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 |
        |---|---|---|---|---|---|---|---|---|---|---|---|---|---|
        | Letter | K keto | G gluten-free | D dairy-free | E egg-free | N tree-nut-free | n peanut-free | A no alcohol | s no added sugar | V vegan | v vegetarian | P pescatarian | S soy-free | H no pork |
        | Value | 1 | 2 | 4 | 8 | 16 | 32 | 64 | 128 | 256 | 512 | 1024 | 2048 | 4096 |

        - `recipes.diet_mask` SMALLINT UNSIGNED, copied to `recipe_list` and indexed; `fc_diet_set` (one line per set that
          occurs: mask, letters `G·V·S`, label, recipe count, ID `D-2306`).
        - At least these diets: `diet_mask & want = want`. Exactly this set: `diet_mask = 2306`.
        - The letters imply each other (vegan ⇒ vegetarian + dairy-free + egg-free; vegetarian ⇒ no pork…), so only
          possible sets are counted as gaps.
        - Bit numbers never move; a new diet takes bit 13 and on.
      - **Reports** (a Reports page; every chart is clickable into the recipes behind it, and any slice can be saved as a set):
        - Coverage pie: recipes that match no diet set at all vs matched.
        - The biggest sets, and the long tail.
        - Gaps: possible sets with no recipes, with the nearest sets (one or two letters away) and *Make it fit*.
        - The same charts by category, cuisine, source, or inside any set.
        - Household members keep their diet set as a number; reports show what fits each person and the whole household.
- [ ] **Standards for the whole database** (draft with counts first): full unit names or one set of short forms; fraction
      repair (the source lost the slash: "12 lb" = 1/2 lb, "1 14 cups" = 1 1/4 cups); the same rules for every import.
- [ ] **One-time copy .41 → .8** (2026-12-06): .41 is the work copy. Dump 4.3 GB in 33 s; load into `foodcraft_new` on .8,
      row counts compared, then one rename swap (the old .8 tables kept as `foodcraft_old_20261206`).
