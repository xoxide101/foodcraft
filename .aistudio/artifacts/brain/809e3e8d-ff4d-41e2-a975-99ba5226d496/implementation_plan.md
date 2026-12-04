# FoodCraft — Multi-User Recipe Archive & Lifestyle Remix Studio

A multi-user recipe database platform engineered to search massive recipe collections, sync with your local `D:\foodcraft` storage folder, enforce granular per-person visibility and sharing permissions, allow every member to upload their own recipes, and remix dishes or generate tailored meal ideas for specific lifestyle choices.

---

## User Review & Critical Decisions

> [!IMPORTANT]
> The plan has been updated to integrate **`D:\foodcraft`** as your local archive workspace and adopt the **FoodCraft** name. Please review the updated storage strategy below and click **Proceed** when ready to build. During setup, you will also be prompted to accept Firebase provisioning terms so multi-user authentication and cloud sharing can be activated.

- **Confirmed — Local Storage at `D:\foodcraft`**: FoodCraft supports your `D:\foodcraft` folder through a dual-mode local storage bridge:
  1. **Direct Local Server Storage (when run on your Windows PC)**: Configures `LOCAL_ARCHIVE_DIR=D:\foodcraft` so the Express backend reads, indexes, and writes recipe files, remixes, and exports directly inside `D:\foodcraft` (`recipes/`, `remixes/`, `imports/`).
  2. **Browser Folder Connector (when run in the cloud preview)**: Because web browsers cannot silently access a local drive path from a cloud URL without permission, the **Local Archive** panel provides a one-click **Connect `D:\foodcraft` Folder** picker (File System Access API, plus an iframe-safe folder/file upload and export-bundle fallback) to stream-index files from `D:\foodcraft` into IndexedDB and export new recipes/remixes back to `D:\foodcraft`.
- **Confirmed — Multi-User Accounts & Selective Access**: Members sign in with Google accounts. Every recipe and collection has an explicit visibility tier (`Private`, `Shared with specific people`, or `Public`), ensuring your personal archive is only visible to the exact people you grant access to.
- **Confirmed — Member Uploads**: Every signed-in user can author individual recipes, save remixes, and bulk-upload their own CSV/JSON/JSONL recipe files under their own ownership and sharing rules.
- **Recommended Default — Hybrid Cloud Vault + High-Capacity Local Archive**: Multi-user accounts, shared recipes, collections, permissions, and saved remixes live in **Firebase Firestore**, while multi-million-row raw recipe datasets stream from `D:\foodcraft` into a fast local index with one-click selective publishing to the Cloud Vault.
- **Recommended Default — AI Culinary Remixer & Lifestyle Engine**: Uses Gemini (`gemini-4-hydrogen` via secure server-side API routes) for structured recipe remixing, ingredient substitution diffs, two-recipe fusion, and lifestyle-driven meal ideation across Keto/Low-Carb, Plant-Based/Vegan, High-Protein/Athletic, Allergen-Free, Mediterranean/Whole-Food, and Quick/Budget profiles.
- **Recommended Default — Editorial Culinary Workbench Aesthetic**: Crisp warm-alabaster and paper-white surfaces with deep charcoal ink, botanical forest-green accents, and editorial serif (`Fraunces`) + crisp geometric sans (`Plus Jakarta Sans`) typography.

---

## 1. Overview & Core Concept

- **What It Does**: FoodCraft unifies five culinary workflows in a single workspace:
  1. **Searchable Multi-Scope Recipe Database**: Filter and search across four clear scopes — *My Vault*, *Shared With Me*, *Public Catalog*, and *Local `D:\foodcraft` Archive* — by ingredients, cuisine, prep time, and dietary compatibility.
  2. **Granular Sharing & Access Control**: Lock recipes or collections as Private, share them with specific people by verified email address, or publish them to the Public Catalog. Revoking a person's email removes their access immediately at the database security-rule level.
  3. **AI Culinary Remix Studio**: Select any accessible recipe (or combine two dishes into a fusion) and transform it for one or more lifestyle choices, viewing side-by-side ingredient swaps, estimated macro shifts, and adapted step-by-step directions, then saving the remix to your Cloud Vault and/or exporting it to `D:\foodcraft`.
  4. **Lifestyle Meal Idea Generator**: Pick lifestyle goals, enter available pantry items, and generate tailored meal concepts that convert into full saved recipe cards in one click.
  5. **`D:\foodcraft` Local Storage & Bulk Importer**: Connect your `D:\foodcraft` directory (or drop CSV/JSON/JSONL files) to stream-index huge recipe datasets in chunks without browser lockup, save local `.json`/`.jsonl` backups back to `D:\foodcraft`, and selectively publish chosen recipes or batches into your multi-user Cloud Vault.
- **Target Audience / Persona**: Culinary collectors managing vast local archives (millions of recipes stored in `D:\foodcraft`) alongside invited friends, family, clients, or collaborators who need controlled access and lifestyle-adapted cooking ideas.
- **Key Value**: Bridges a massive private local archive on `D:\foodcraft` with secure multi-user cloud sharing and AI-powered lifestyle remixing.

---

## 2. User Experience & Visual Design

### Key User Flows

1. **Sign-In & Workspace Entry**: Visitors can preview the curated Public Catalog immediately. Signing in with Google unlocks their personal *My Vault*, *Shared With Me* recipes, upload tools, access controls, and saved remixes.
2. **Database Search & Inspection**: Users switch scopes (*All Accessible*, *My Vault*, *Shared With Me*, *Public*, *Local `D:\foodcraft`*), search by title or included/excluded ingredients, and filter by lifestyle profile or cook time. Clicking any recipe opens a clean editorial reader with scalable servings, ingredient checklist, visibility status, local export action, and a one-click **Remix This Dish** action.
3. **Remixing a Recipe for a Lifestyle**: Inside the Remix Studio, users choose a source recipe (and an optional second recipe for fusion), toggle target lifestyle goals (e.g., *Keto + Dairy-Free + Under 30 Min*), add pantry notes, and generate a structured remix showing exact ingredient replacements, culinary rationale, nutrition shifts, and updated instructions. Users can save directly to their Cloud Vault (with Private, Shared, or Public visibility) or write the remix JSON straight to `D:\foodcraft`.
4. **Lifestyle Food Ideas**: Users pick their lifestyle profile, enter what is in their fridge/pantry, and receive structured meal concepts grounded in culinary technique, each convertible into a full saved recipe card.
5. **Local `D:\foodcraft` Sync & Member Uploads**:
   - *Single Recipe Composer*: Structured form for title, servings, timing, ingredients, method, lifestyle tags, collection assignment, and visibility (`Private` / `Shared` / `Public` + allowed viewer emails), with an option to mirror a local copy to `D:\foodcraft`.
   - *`D:\foodcraft` Bulk Importer & Local Sync*: Connect the `D:\foodcraft` folder (via File System Access API or local Express filesystem mode when running on Windows) or drop CSV/JSON/JSONL files, auto-map columns (`title`, `ingredients`, `directions`, `cuisine`), stream-index rows into IndexedDB, export curated bundles back to `D:\foodcraft`, and batch-publish selected recipes to the Cloud Vault.
6. **Collections & People Access Manager**: Organize recipes into curated collections (e.g., *Master Archive Picks*, *Client Meal Plans*) and add/remove specific viewer emails to grant or revoke access across the collection or individual recipes.

### Visual Identity & Theme

- **Aesthetic Direction**: Refined editorial cookbook meets high-density culinary database workbench — tactile, calm, and legible for long reading and rapid indexing.
- **Color Palette & Mood (60-30-10 Discipline)**:
  - *60% Dominant Neutral Canvas*: Warm Alabaster (`--background: #F8F7F4`) with crisp white reading surfaces (`#FFFFFF`).
  - *30% Structural Surfaces*: Soft Stone (`#F1EFEA`), hairline borders (`#E4E0D8`), and deep Charcoal Ink (`#18181B`) / Muted Slate (`#57534E`) typography.
  - *10% Focused Accent*: Deep Botanical Forest (`--primary: #1E4D3B`, hover `#163B2D`) for primary actions and active states, paired with disciplined semantic indicators (Sage `#15803D` for Public, Ochre `#B45309` for Shared, Graphite `#44403C` for Private — always paired with explicit text labels).
- **Typography & Hierarchy**:
  - *Display & Recipe Titles*: `Fraunces` (expressive editorial serif with `text-wrap: balance` to prevent orphan headline words).
  - *Body, Forms & Navigation*: `Plus Jakarta Sans` (clean geometric sans optimized for dense ingredient lists and scannable recipe rows).
  - *Counters, Quantities, File Paths & Macros*: `JetBrains Mono` with `tabular-nums` for crisp column alignment.
- **Component Styling & Layout**:
  - Persistent 256px desktop sidebar navigation (collapsible drawer on mobile) paired with a clean 3-zone top bar (contextual breadcrumb, concise scope indicator, single primary CTA + account menu).
  - Single-elevation flat cards with subtle 1px borders; zero nested card-in-card clutter.
  - Strict zero-pill metadata discipline: cook times, cuisines, dietary tags, and access scopes render as quiet unboxed typographic metadata separated by `·` dividers; button styling is reserved strictly for interactive controls and segmented filters.
  - Curated bespoke culinary editorial photography generated for featured showcase cards with resilient CSS/SVG fallbacks.

### Interactive Feedback & Motion

- Sub-200ms hover and state transitions using compositor-only `transform` and `opacity`.
- Skeleton loading states matching recipe card/table geometry during cloud fetches and AI remix generation.
- Clear empty states with direct calls to action (e.g., *"Connect `D:\foodcraft`"*, *"Import Recipe Batch"*, or *"Share a Collection"*), inline validation feedback, and non-blocking toast confirmations for saves, shares, local exports, and imports.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1: Dual-Mode `D:\foodcraft` Storage + Cloud Vault**
  - *Chosen Approach*: Combines a **Browser Folder Connector + IndexedDB Streaming Archive** (works immediately in cloud preview by selecting `D:\foodcraft` or uploading files, plus one-click export packs for `D:\foodcraft`) with **Direct Express Local Filesystem Endpoints** (`LOCAL_ARCHIVE_DIR=D:\foodcraft` in `.env.example`, active automatically when running FoodCraft on your Windows machine), alongside **Firebase Firestore** for multi-user accounts and shared collections.
  - *Why*: Cloud-hosted web previews run on remote Linux servers and inside browser sandboxes that cannot directly read a user's `D:\` drive without user consent. Supporting both the browser folder connector and native local-server directory mode guarantees seamless operation both in the hosted preview and when running locally on Windows against `D:\foodcraft`, without hitting cloud write quotas on 4M+ files.
  - *Alternatives Considered*: Server-only local filesystem access (fails in remote cloud preview); cloud-only upload of 4M records (exhausts free-tier database write quotas immediately).

- **Decision 2: Verified-Email Access Lists Enforced Directly in Firestore Security Rules**
  - *Chosen Approach*: Each recipe and collection stores `ownerId`, `visibility` (`private` | `shared` | `public`), and a bounded `sharedWithEmails` list. Firestore security rules validate `request.auth.token.email_verified == true` and enforce visibility directly on `get`, `list`, `create`, `update`, and `delete`.
  - *Why*: Prevents unauthorized users from ever reading private or unshared recipes even if they inspect network requests or bypass the UI, while keeping list queries fast and free of expensive per-document rule lookups.
  - *Alternatives Considered*: Client-side filtering (insecure — leaks private recipes); unbounded member arrays (fails Firestore scalability and rule limits).

- **Decision 3: Server-Side Structured AI Remixing (`gemini-4-hydrogen`)**
  - *Chosen Approach*: All AI remixing and lifestyle idea generation runs through dedicated Express backend endpoints using the `@google/genai` SDK with strict JSON `responseSchema` outputs.
  - *Why*: Keeps API credentials strictly server-side, guarantees clean structured ingredient swap tables and nutrition comparisons on the frontend, and delivers fast, reliable responses without requiring paid-tier-only models.
  - *Alternatives Considered*: Static rule-based synonym replacement (too brittle for complex culinary chemistry across diverse cuisines and combined lifestyles).

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Component Diagram

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│                           FoodCraft Web Client                               │
│  ┌───────────────────┐  ┌─────────────────────────────────────────────────┐  │
│  │ Workspace Nav     │  │ Active Workspace Viewport                       │  │
│  │ • Explorer        │  │  • Recipe Explorer (Search, Facets, Reader)     │  │
│  │ • Remix Studio    │  │  • Remix Studio (1-Dish & 2-Dish Fusion Diff)   │  │
│  │ • Lifestyle Ideas │  │  • Lifestyle Ideas (Pantry + Goal Generator)    │  │
│  │ • Collections &   │  │  • Collections & Access (Visibility & Emails)   │  │
│  │   Access Control  │  │  • Upload & D:\foodcraft Sync (Form + Streamer) │  │
│  │ • Local & Upload  │  │                                                 │  │
│  └───────────────────┘  └────────────────────────┬────────────────────────┘  │
│                                                  │                           │
│       ┌──────────────────────────────────────────┼───────────────────┐       │
│       ▼                                          ▼                   ▼       │
│  ┌──────────────────────┐              ┌────────────────────┐  ┌──────────┐  │
│  │ Local Storage Engine │              │ Firebase Client SDK│  │ REST API │  │
│  │ • Folder Picker      │              │ Auth + Firestore   │  │ Client   │  │
│  │   (D:\foodcraft)     │              │ Real-Time Queries  │  │          │  │
│  │ • IndexedDB Streamer │              │ & Security Rules   │  │          │  │
│  │ • JSON/CSV Exporter  │              │                    │  │          │  │
│  └──────────────────────┘              └─────────┬──────────┘  └────┬─────┘  │
└──────────────────────────────────────────────────┼──────────────────┼────────┘
                                                   │                  │
                                                   ▼                  ▼
                                       ┌────────────────────┐  ┌───────────────┐
                                       │ Firebase Cloud     │  │ Express Server│
                                       │ • Google Auth      │  │ /api/remix    │
                                       │ • Firestore DB     │  │ /api/ideas    │
                                       │ • Hardened Rules   │  │ /api/local/*  │
                                       └────────────────────┘  │  ├─► Gemini   │
                                                               │  └─► D:\food  │
                                                               │      craft    │
                                                               │  (local run)  │
                                                               └───────────────┘
```

### Data Model & State

- **Users (Split PII Pattern)**:
  - Public curator profile (display name, handle, avatar, default lifestyle preferences) readable by authenticated users for attribution.
  - Private account record (verified email, local archive preference path `D:\foodcraft`, saved dietary defaults) restricted strictly to the owner.
- **Recipes (Cloud Vault)**:
  - Core culinary record: `title`, `description`, `cuisine`, `prepMinutes`, `cookMinutes`, `servings`, `ingredients` (structured list), `instructions` (ordered steps), `lifestyleTags`, `nutritionSummary`, `sourceType` (`original` | `imported` | `remix`), and optional `parentRecipeId`.
  - Access control fields: `ownerId`, `ownerName`, `collectionId` (optional), `visibility` (`private` | `shared` | `public`), `sharedWithEmails` (normalized lowercase emails, max 50), and server-validated `createdAt` / `updatedAt`.
- **Collections (Access Groups)**:
  - Named groupings owned by a user (`name`, `description`, `visibility`, `sharedWithEmails`, `recipeCount`) allowing batch permission updates across related recipes.
- **Remixes (Saved Adaptations)**:
  - Persists AI-generated adaptations linked to a source recipe (`parentRecipeId`, `targetLifestyles`, `ingredientSwaps` diff list, `rationale`, `remixedIngredients`, `remixedInstructions`, `nutritionNotes`, `visibility`, `sharedWithEmails`).
- **Local `D:\foodcraft` Archive Store (IndexedDB + Folder Handle / Local Server FS)**:
  - High-volume local index storing streamed CSV/JSON/JSONL recipe records with normalized search tokens, source filename metadata, direct file write/export back to `D:\foodcraft`, and a one-click **Publish to Cloud Vault** bridge.

### Interactive Component & State Mapping

- **Auth & Access State**: Firebase auth listener hydrates user session, runs parallel rule-scoped queries (`My Recipes`, `Shared With Me`, `Public Recipes`, `My Collections`), and guards write/share actions until signed in.
- **Explorer Filter Pipeline**: Live debounced text query + ingredient include/exclude + lifestyle toggles + scope switcher filter merged cloud and local `D:\foodcraft` results with pagination and instant reader drawer selection.
- **Remix Studio Flow**: Selecting a recipe populates the Remix Studio; submitting calls `/api/remix` with loading skeleton and error recovery; user reviews structured swap diff and clicks **Save Remix to Vault** (choosing Private, Shared, or Public visibility) or **Export to `D:\foodcraft`**.
- **Access & Sharing Panel**: Adding or removing an email validates email format, updates `sharedWithEmails` and `visibility` in Firestore with strict schema validation, and can propagate access changes across all recipes in a collection.
- **Local `D:\foodcraft` Sync & Streaming Pipeline**: Supports connecting `D:\foodcraft` via File System Access API (or direct local Express filesystem routes when run locally on Windows), plus chunked streaming (`File.slice` / `ReadableStream`) of massive CSV/JSON/JSONL files with live indexed row counters, pause/cancel controls, and JSON/CSV export directly into `D:\foodcraft`.

### Key Sequences & Integrations

- **Firebase Provisioning & Hardened Rules**: Provisioned via Firebase integration with a complete `firebase-blueprint.json`, ESLint security-rule verification, and red-team audited `firestore.rules` enforcing zero-trust visibility boundaries and strict field/size validation.
- **Gemini Server Integration**: Express server hosts `/api/remix` and `/api/ideas` using `@google/genai` with `gemini-4-hydrogen` and strict JSON `responseSchema`, propagating clean error messages to the client if any upstream request fails.
- **Local Filesystem Bridge**: Express server checks `LOCAL_ARCHIVE_DIR` (configured in `.env.example` as `D:\foodcraft`) with strict path-traversal guards (`path.resolve` containment check) so local Windows deployments can read/write `D:\foodcraft` directly while cloud deployments cleanly fall back to the browser folder connector and IndexedDB.
