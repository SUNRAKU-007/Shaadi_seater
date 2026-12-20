# ShaadiSeater — Wedding Seating Planner & Cloud Solver

A full-stack wedding seating planner combining a **Vite + React** interactive Seating Studio (`frontend/`) with a **FastAPI + AWS SAM** serverless backend (`src/`). Manage wedding guests, family relationships, SVG venue floor plans, and seating conflicts, and run asynchronous seating optimization jobs via AWS Step Functions, Lambda, and DynamoDB.

## Live Deployment

- **Web App (AWS Amplify):** https://shaadi-seater.amplify.app
- **REST API (AWS API Gateway, `ap-south-1`):** `https://1ktzkwsi78.execute-api.ap-south-1.amazonaws.com`

Open the web app to explore the built-in **Local Workspace** right away, or click **Connect Live API** in the sidebar to sign in with an Event ID and API key *(kept in browser `sessionStorage` only; never stored in source code or `.env` files)*.

## Frontend Workspaces (`frontend/`)

- **Overview:** Event dashboard with occupancy, VIP placement, and rule-conflict summaries.
- **Guests & Rules:** Family grouping, bulk actions, slide-out detail drawer, CSV upload with row-by-row validation & template download, and Keep Together / Keep Apart relationship rules.
- **Venue Designer:** Interactive SVG floor-plan editor with Stage/Mandap, DJ, Exits, draggable/resizable tables, smart alignment guides, fit-to-screen, and JSON layout import/export.
- **Seating Workspace:** Interactive seating canvas with hover tooltips, conflict connector lines, issue filters, searchable unseated panel, drag-and-drop & click-to-assign empty seats, and 400+ guest level-of-detail rendering.
- **Optimize & History:** Full and Minimal-Change optimization with live elapsed job status, table utilization bars, plain-language violation reports, and arrangement version history.
- **Final Arrangement:** Instant guest table lookup, print-ready table sheets, and one-click CSV export.

## Local Development

### Backend (FastAPI)

Set `LOCAL_DEV=true` to enable interactive API docs (`/docs`, `/redoc`, `/openapi.json`) and CORS middleware for `CORS_ALLOW_ORIGIN`:

```powershell
$env:LOCAL_DEV = "true"
$env:API_KEY = "dev-local-key"
$env:CORS_ALLOW_ORIGIN = "http://localhost:3000"
$env:TABLE_NAME = "SeatingTable"
.venv\Scripts\uvicorn src.main:app --reload
```

Or on macOS/Linux:

```bash
LOCAL_DEV=true API_KEY=dev-local-key CORS_ALLOW_ORIGIN=http://localhost:3000 TABLE_NAME=SeatingTable uvicorn src.main:app --reload
```

### Frontend (Vite + React)

The dev server runs strictly on `http://localhost:3000` to match the API's default CORS origin:

```powershell
cd frontend
npm install
npm run dev
```

Copy `frontend/.env.example` to `frontend/.env.local` if you want to set a default `VITE_API_URL` locally.

> **Security Warning:** The shared `API_KEY` is stored in the Lambda function's environment variables. Anyone with read permissions to the AWS account/Lambda configuration can see it. Rotate it regularly and avoid committing real keys or `.env` files to source control.

## Tests

Run the full backend test suite (all AWS calls are isolated and mocked with `moto` and `unittest.mock`):

```powershell
.venv\Scripts\pytest -q
```

Build the frontend to verify production bundling:

```powershell
cd frontend
npm run build
```

## Full-Stack Deployment

### 1. Backend (AWS SAM)

From the repository root:

```powershell
sam build
sam deploy `
  --stack-name shaadi-seater `
  --region ap-south-1 `
  --resolve-s3 `
  --capabilities CAPABILITY_IAM `
  --parameter-overrides "ApiKey=<YOUR_API_KEY> AllowedOrigins=http://localhost:3000,https://shaadi-seater.amplify.app"
```

*(If using `sam deploy --guided`, answer **`N`** when asked to save arguments to `samconfig.toml`, and answer **`Y`** to the unauthenticated route prompts since auth is enforced via the `X-API-Key` header in FastAPI.)*

After deploying, run the smoke test against the deployed endpoint (only prints status codes and counts, never the key):

```powershell
$env:API_URL = "https://1ktzkwsi78.execute-api.ap-south-1.amazonaws.com"
$env:API_KEY = "<your-api-key>"
.venv\Scripts\python scripts\smoke_test.py
```

### 2. Frontend (AWS Amplify)

**Git Auto-Deploy (Recommended):**
1. Connect this GitHub repository in **AWS Amplify** (`main` branch).
2. Enable monorepo mode and set **Root Directory** to `frontend`.
3. Set build command to `npm run build` and output directory to `dist`.
4. Add environment variable `VITE_API_URL=https://1ktzkwsi78.execute-api.ap-south-1.amazonaws.com`.
5. Deploy — Amplify publishes to `https://shaadi-seater.amplify.app`.

**Manual Zip Deploy:**
```powershell
cd frontend
$env:VITE_API_URL = "https://1ktzkwsi78.execute-api.ap-south-1.amazonaws.com"
npm run build
Compress-Archive -Path dist\* -DestinationPath shaadi-seater-dist.zip -Force
```
Upload `shaadi-seater-dist.zip` in **AWS Amplify → Deploy without Git**.

## API Endpoints

All routes except `GET /health` require the `X-API-Key` header.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Health check (unauthenticated) |
| `GET` | `/events/{event_id}/guests` | List guests for an event |
| `GET` | `/events/{event_id}/guests/{guest_id}` | Get a single guest |
| `POST` | `/events/{event_id}/guests` | Create a guest |
| `PATCH` | `/events/{event_id}/guests/{guest_id}` | Partially update a guest |
| `DELETE` | `/events/{event_id}/guests/{guest_id}` | Delete a guest and cascade-delete their conflicts |
| `POST` | `/events/{event_id}/guests/upload` | Bulk upsert guests from a CSV file |
| `GET` | `/events/{event_id}/tables` | List tables for an event |
| `GET` | `/events/{event_id}/tables/{table_id}` | Get a single table |
| `POST` | `/events/{event_id}/tables` | Create a table |
| `PATCH` | `/events/{event_id}/tables/{table_id}` | Partially update a table |
| `DELETE` | `/events/{event_id}/tables/{table_id}` | Delete a table |
| `GET` | `/events/{event_id}/conflicts` | List seating conflicts for an event |
| `POST` | `/events/{event_id}/conflicts` | Create a seating conflict (`keep_apart` or `keep_together`) |
| `DELETE` | `/events/{event_id}/conflicts/{guest_a}/{guest_b}` | Delete a seating conflict (order-independent) |
| `GET` | `/events/{event_id}/arrangement` | Get the current arrangement |
| `GET` | `/events/{event_id}/arrangements` | List arrangement version history (summaries only, newest first) |
| `POST` | `/events/{event_id}/optimize` | Start an async optimization job (`202 Accepted`) |
| `GET` | `/jobs/{job_id}` | Poll optimization job status (`QUEUED`, `RUNNING`, `SUCCEEDED`, `FAILED`) |

## Optimizer Contract

To replace the greedy stub solver, edit **only** `src/optimizer/interface.py` and keep the exact function signature:

```python
def optimize(inp: OptimizerInput) -> OptimizerOutput:
```

Output validation enforced by `src/lambdas/optimizer_handler.py`:
- **Completeness:** Every active guest in `inp.guests` must appear **exactly once** in either `assignments` or `unseated` (no missing guests, no unknown guests, no duplicates, no guest in both).
- **Validity:** Every assigned `table_id` must exist in `inp.tables` and no table may exceed its `capacity`.
- **Finite score:** `score` must be a finite float (`allow_inf_nan=False`).
- **JSON-serializable violations:** `violations` must contain only plain JSON types (`json.dumps(output.violations, allow_nan=False)`).
