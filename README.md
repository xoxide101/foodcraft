# FoodCraft

**FoodCraft** is an open-source (MIT), local-first, multi-user recipe archive and lifestyle remixing studio built to run **anywhere on your own hardware** — from a zero-setup local browser vault up to a 24/7 QNAP / Proxmox LAN server.

Maintained for [github.com/xoxide101](https://github.com/xoxide101).

---

## Which Mode Should You Use? (Quick Comparison)

With **zero configuration**, FoodCraft uses a local database automatically. Choose the mode that fits your setup:

| Mode | How to Launch | Database | What You Get |
| --- | --- | --- | --- |
| **1. Direct Browser (No Server, No Docker)** | Open `index.html` directly from a folder (`file://`) or plain static web server | Browser `IndexedDB` | **Lightweight Direct-Browser Vault**: search, add, view, delete recipes, import small CSV/JSON/JSONL files (up to 2,000 rows), export SQLite/MySQL `.sql`, and generate `.env` / `docker-compose.yml`. *Does not include multi-user login/sharing, Remix Studio, Ideas, Collections, Google Drive import, or SQLite/FTS5.* |
| **2. Local Direct App (No Docker)** | Double-click `start-windows.bat` (Windows AMD x64) or run `./start-linux.sh` (Linux) | Built-in local **SQLite + FTS5** (`./data/foodcraft.db` or `D:\foodcraft`) | **Full FoodCraft Application**: Explorer, Remix Studio, Lifestyle Ideas, Collections, multi-user accounts & per-person sharing, Google Drive streaming, live MySQL/MariaDB tools, and fast SQLite/FTS5 for multi-million-row archives. |
| **3. Always-On Server (Docker or Proxmox LXC)** | `docker compose up -d --build` (QNAP / Proxmox `linux/amd64`) or `install-proxmox-lxc.sh` | Persistent local **SQLite + FTS5** on host volume | **Same full FoodCraft Application** running 24/7 on your LAN host (e.g. `192.168.43.8:3000`) so multiple people and devices share one central archive. |
| **4. MySQL / MariaDB Tools & Migration** | `deploy/mysql/create-database.sql`, `db/schema.mysql.sql`, or **Import & SQL → Server, Docker & MySQL** | External **MySQL 8 / MariaDB 10.6+** (`192.168.43.8:3306`) | Live connection testing, one-click 11-table `utf8mb4` + `FULLTEXT` schema initialization, and streaming MySQL/MariaDB-compatible `.sql` dump exports. *(Note: the running FoodCraft server stores active runtime tables in SQLite and provides live MySQL/MariaDB testing, schema setup, and `.sql` export/migration scripts.)* |

---

## Option A — Direct Browser Vault (Zero Install, Zero Docker)

Simply double-click **`index.html`** in your local FoodCraft folder (or host the folder on any static web server).

Because raw `index.html` cannot compile TypeScript/React directly in a browser, FoodCraft automatically detects direct-folder or static-server launches and boots the **Direct-Browser Local Vault** instead of a blank screen. Use it for smaller personal recipe lists, quick CSV/JSON imports, `.sql` exports, or configuring/connecting to a running FoodCraft server.

---

## Option B — Run Full FoodCraft Locally Without Docker (Windows AMD x64 / Linux)

Best for full features on your PC or a local Linux machine with zero Docker dependency:

### Windows (`x86_64`)
1. Install [Node.js 20 or 22 LTS (x64)](https://nodejs.org/).
2. Double-click **`start-windows.bat`** inside the FoodCraft folder.
3. On first run it installs dependencies, builds the production UI (`dist/`), starts the local SQLite server, and opens `http://localhost:3000` automatically.
   - Data is stored in `.\data` right beside the app by default (or change `FOODCRAFT_DATA_DIR=D:\foodcraft` in `.env`).

### Linux / QNAP SSH / Proxmox Shell (No Docker)
```bash
chmod +x start-linux.sh
./start-linux.sh
```

---

## Option C — QNAP Container Station or Proxmox Docker (`x86_64` / `192.168.43.8`)

### Built-in SQLite + FTS5 (Fastest Single-Container Setup)
```bash
cp .env.example .env
# Edit HOST_DATA_DIR in .env (e.g. /share/Container/foodcraft/data on QNAP or /opt/foodcraft/data on Proxmox)
docker compose up -d --build
```
Open `http://192.168.43.8:3000`.

### Docker + External MySQL / MariaDB Environment (`192.168.43.8`)
```bash
docker compose -f deploy/docker-compose.mysql.yml up -d --build
```

### Exposing Behind an Existing Apache / Nginx WWW Server
Do **not** point Apache/Nginx `DocumentRoot` directly at the raw FoodCraft source directory (which serves raw `.tsx` files). Instead, run FoodCraft on port `3000` (via Docker or `./start-linux.sh`) and reverse-proxy to `http://127.0.0.1:3000` using the ready-to-use snippets in **`deploy/www/reverse-proxy-192.168.43.8.conf`**.

---

## Option D — Proxmox VE LXC Container (No Docker, `systemd`)

Inside a Debian 12 or Ubuntu 22.04/24.04 `x86_64` LXC container:
```bash
sudo bash deploy/proxmox/install-proxmox-lxc.sh
```
Installs Node.js 22, builds FoodCraft, and enables `foodcraft.service` to start automatically on boot.

---

## Option E — MySQL / MariaDB Setup (`192.168.43.8:3306`)

1. Edit the placeholder password inside `deploy/mysql/create-database.sql` and run it on your MySQL/MariaDB server.
2. Load `db/schema.mysql.sql` either via CLI:
   ```bash
   mysql -h 192.168.43.8 -u foodcraft -p foodcraft < db/schema.mysql.sql
   ```
   **or** directly inside the FoodCraft UI under **Import & SQL → Server, Docker & MySQL → Test Connection & Initialize Schema**.
3. Click **Export MySQL / MariaDB .SQL** in the same panel to stream a MariaDB/MySQL-compatible `.sql` dump of your archive.

---

## Portable Folder Layout (`FOODCRAFT_DATA_DIR`)

Inside `./data`, `D:\foodcraft`, or your mounted Docker data directory:
- `foodcraft.db` — Primary SQLite WAL database + FTS5 full-text search index
- `imports/` — Drop multi-GB `.csv`, `.tsv`, `.json`, or `.jsonl` files here for direct native-disk ingestion (unlimited rows)
- `exports/` — Generated portable SQLite `.sql`, `.sql.gz`, MySQL/MariaDB `.sql`, and `.jsonl` backups

---

## License

Released under the [MIT License](./LICENSE).
