# Destila Plan Readiness Command Center

Full-stack Plan Readiness Score engine, interactive drill-down dashboard, What-If simulator, November back-test, and Bonus Value Chain Inbox built for the Destila Full Stack Engineer take-home.

## Quick Start (One Command — No Docker Required)

Place the provided `data/` folder in the repository root (`data/tables/*.csv` and `data/bonus/value_chain_inbox.csv`), then run:

```bash
python run.py
```

`run.py` automatically creates/reuses the Python virtualenv, installs backend dependencies if missing, builds the React frontend (`frontend/dist`) if missing or stale, and serves both the UI and API from a single process:

- **App UI:** http://localhost:8000
- **API Docs (Swagger):** http://localhost:8000/docs
- **Run Tests (one command):** `python run.py --test`
- **Useful Flags:** `--port 8080`, `--data-dir /path/to/data`, `--rebuild`

## Quick Start (One Command via Docker)

```bash
docker compose up --build
```

- **App UI:** http://localhost:5173
- **API Docs (Swagger):** http://localhost:8000/docs

## Manual Local Development (Hot-Reload)

### 1. Backend (FastAPI + SQLite + pytest)
```powershell
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
pytest -v
uvicorn main:app --reload --port 8000
```

### 2. Frontend (React + TypeScript + Vite + Recharts)
```powershell
cd frontend
npm install
npm run dev
```

Open http://localhost:5173.

## Key Results
- **1 Nov Back-test (strictly leak-free):** Predicted **49.3%** vs. **52.8% FIFO actual** (-3.5 pts; per-order `r = 0.710`). Excluding one unforeseeable post-cutoff domestic PO (`PO-5302`, raised 20 Nov for 800 units = 3.7%), predicted **49.3% vs 49.1% actual**.
- **December Readiness (as of 15 Dec, within-month):** **41.1% units / 42.1% value** (`₹13.20 Cr` at risk; `30.7% / 31.3%` on planned build dates).
- **January Draft Preview (as of 15 Dec):** **28.9%**, catching **950 units** blocked on pending BOMs (`CH-90-BC`, `HB-4B-BR`).
- **100% Arithmetic Reconciliation:** Every level (`Month → Day → Order → Product`) and the ranked Chase List reconcile exactly to the headline totals.
- **Bonus Value Chain Inbox:** Dual-persona interface (**CEO View** with deduplicated customer ₹ at risk and owner workload; **Buyer View** with personal action queue and supplier call-first ranking; interactive Customer → SO → FG → RM tree).
