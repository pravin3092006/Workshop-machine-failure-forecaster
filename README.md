# Workshop Machine Failure Forecaster (ML-10)

**AI-Powered Predictive Maintenance and Machine Failure Forecasting System**

A full-stack predictive maintenance platform built around the **UCI AI4I 2020 Predictive Maintenance Dataset** and aligned with the Cybernaut EdTech **ML-10 Software Requirements Specification** (FR-01–FR-05, NFR-01–NFR-03, Acceptance Tests AT-01, AT-02, and AT-03).

---

## Project Structure

```
.
├── src/                    # React + TypeScript + Vite + Tailwind CSS + Recharts frontend
│   ├── components/         # Layout shell, navy sidebar, reusable UI primitives, modals
│   ├── lib/                # API client and CSV / PDF (jsPDF) export utilities
│   ├── pages/              # All 13 functional pages
│   └── types.ts            # Shared TypeScript interfaces
├── server.ts               # Integrated full-stack Express + Vite server (Port 3000)
├── server/                 # Integrated SQLite (node:sqlite) DB, REST API & real ML engine
│   ├── db.ts               # Persistent SQLite schema, audit helper & clearly labeled demo seed
│   ├── ml.ts               # Real Tool-Wear Baseline, Random Forest & Gradient Boosting engine
│   ├── routes.ts           # Validated REST API routes (Zod + Multer + PapaParse)
│   └── sampleData.ts       # Deterministic synthetic AI4I 2020 benchmark generator (demo only)
├── backend/                # Standalone Python FastAPI + SQLAlchemy + Scikit-learn backend
│   ├── main.py             # FastAPI REST endpoints
│   ├── ml_engine.py        # Scikit-learn training, evaluation & joblib artifact persistence
│   ├── models.py           # SQLAlchemy ORM models (SQLite / PostgreSQL-ready)
│   ├── database.py         # Database connection layer (reads DATABASE_URL)
│   └── requirements.txt    # Python dependencies
└── data/                   # Auto-created persistent SQLite DB & trained model artifacts
```

---

## Quick Start (Integrated Full-Stack App)

1. Install Node.js dependencies (Node 22+ required for built-in `node:sqlite`):
   ```bash
   npm install
   ```
2. Start the development server (runs both the React frontend and the Express + SQLite + ML API on port `3000`):
   ```bash
   npm run dev
   ```
3. Build for production:
   ```bash
   npm run build
   npm start
   ```

On first launch, the application automatically:
- Initializes `data/workshop.sqlite` with all tables.
- Seeds **clearly labeled demo inventory records** (8 machines, 4 technicians, maintenance/inspection history) and a **1,600-row synthetic AI4I 2020 benchmark demo dataset**.
- Trains the three actual ML models (**Tool-Wear Baseline**, **Random Forest Classifier**, and **Gradient Boosting Classifier**) with strict data-leakage prevention and saves their serialized artifacts under `data/models/`.

---

## Running the Standalone Python FastAPI + Scikit-learn Backend

For Python/Scikit-learn academic submission or PostgreSQL deployment:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn backend.main:app --reload --port 8000
```

Interactive OpenAPI documentation is available at `http://localhost:8000/docs`.

To switch from SQLite to PostgreSQL:
```bash
export DATABASE_URL="postgresql+psycopg2://user:password@localhost:5432/workshop_ml10"
uvicorn backend.main:app --reload --port 8000
```

---

## Dataset & Machine-Learning Integrity Notes

- **Dataset Reference**: [UCI AI4I 2020 Predictive Maintenance Dataset](https://archive.ics.uci.edu/dataset/601/ai4i+2020+predictive+maintenance+dataset)
- **No Machine Type Mapping**: Workshop inventory fields (`Machine Name`, `Machine Type` such as Chain, Wood, Milling, Drilling) are strictly separated from the AI4I `Type` column (`L`, `M`, `H`), which represents **product quality variants**.
- **Leakage Prevention (NFR-01)**: `UDI`, `Product ID`, `TWF`, `HDF`, `PWF`, `OSF`, and `RNF` are excluded from model training inputs. Standard scaling is fitted solely on the training split.
- **No Guaranteed Failure Prevention (NFR-02)**: Predictions for custom workshop machine categories display the mandatory disclaimer: *"Experimental AI4I benchmark estimate — not validated for this machine category."*
- **Honest Analytics**: False alarms per day are calculated strictly from predictions that have recorded actual outcomes; otherwise, the UI displays *"Insufficient data"*.
- **Acceptance Tests Supported**:
  - **AT-01**: Post-maintenance tool wear reset boundaries are preserved in maintenance logs and prediction forms.
  - **AT-02**: New machines without prior failure history trigger explicit applicability warnings.
  - **AT-03**: Interactive technician capacity simulation in the Inspection Scheduler recalculates scheduled vs. deferred inspections and missed-event risk trade-offs.

---

## License & Academic Note

Built for academic machine-learning mini-project demonstration (Cybernaut EdTech ML-10). All sample/demo records are clearly labeled.
