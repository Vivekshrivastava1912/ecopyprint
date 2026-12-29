# Ecopy Print Hub (`ecopyprint`)

Separate **Super Admin + Shop Owner Portal** and **Local Windows Auto-Print Agent** connected to the **same MongoDB (`ecopy`)** database as the `Ecapy` customer web app.

## Structure
```text
ecopyprint/
├── server/     # Express API (:5070) — JWT Auth, Super Admin, Shop Owner & Agent Queue APIs
├── client/     # React + Vite + Tailwind Dashboard (:5174)
└── agent/      # Local Windows PC background auto-print agent (silent printing + heartbeat)
```

## Roles
1. **`SUPER_ADMIN`**
   - Views **all shops/kiosks**, combined revenue + per-shop revenue bars, live PC Agent connection health, and all print jobs.
   - Can add new shops and create/enable/disable **Shop Owner** accounts (each assigned to a specific `kioskId`).
   - Can open/inspect any individual shop dashboard.
2. **`SHOP_OWNER`**
   - Strictly restricted to their assigned `kioskId`.
   - Views their shop's revenue (total + today), active FIFO print queue, print history, B&W vs Color split, and live printer/PC agent connection status.
   - Can **Pause / Resume Auto-Print**, rotate/copy their PC `AGENT_KEY`, and manually mark jobs Done / Fail / Re-Queue.

## Quick Start (Local)

### 1. Backend & Seed
```bash
cd server
npm install
# server/.env already points to the shared Ecopy MongoDB database (`ecopy`)
npm run seed      # Creates SUPER_ADMIN, starter EX-01 owner & per-kiosk agentKeys
npm run dev       # Starts API on http://localhost:5070
```

### 2. Web Portal (`client/`)
```bash
cd client
npm install
npm run dev       # Opens on http://localhost:5174
```

### 3. Local PC Auto-Print Agent (`agent/`)
1. Login to the portal as Shop Owner (or Super Admin → Open Shop).
2. Click **PC Agent Setup** and copy the generated config into `agent/.env`.
3. Run:
```bash
cd agent
npm install
npm start
```
- Starts in **`DRY_RUN=true`** mode (downloads & logs jobs safely without wasting paper).
- Set **`DRY_RUN=false`** when ready to print on the physical printer.
- For **exact silent PDF printing** (exact copies, B&W/color, duplex, pageRange with ZERO browser popup), install **SumatraPDF** and set `SUMATRA_PDF_PATH` in `agent/.env`.

## Default Seed Accounts (Change Immediately!)
- **Super Admin**: `admin@ecopy.io` / `ChangeMeAdmin@123`
- **Shop Owner (`EX-01`)**: `ex01@ecopy.io` / `ChangeMeShop@123`
*(Configured via `SEED_ADMIN_*` and `SEED_OWNER_PASSWORD` in `server/.env`.)*

## Ports
| App | Client | Server |
| :--- | :---: | :---: |
| `Ecapy` (Customer Web) | `:5173` | `:5050` |
| `ecopyprint` (Admin / Shop Hub) | `:5174` | `:5070` |
