# Shaadi Seating Solver API

A FastAPI + AWS SAM backend for managing wedding seating events (guests, tables, and seating conflicts) and running asynchronous seating optimization jobs via AWS Step Functions and Lambda. Data is stored in a single DynamoDB table with versioned arrangements and optimistic concurrency control.

## Local Development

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

> **Security Warning:** The shared `API_KEY` is stored in the Lambda function's environment variables. Anyone with read permissions to the AWS account/Lambda configuration can see it. Rotate it regularly and avoid committing real keys or `.env` files to source control.

## Tests

Run the full test suite (all AWS calls are isolated and mocked with `moto` and `unittest.mock`):

```powershell
.venv\Scripts\pytest -q
```

## Deployment (AWS SAM)

```powershell
sam build
sam deploy --guided
```

When prompted by `sam deploy --guided` to save arguments to `samconfig.toml`, answer **`N`**.

After deploying, you can run the smoke test against the deployed endpoint (only prints status codes and counts, never the key):

```powershell
$env:API_URL = "https://<api-id>.execute-api.<region>.amazonaws.com"
$env:API_KEY = "<your-api-key>"
.venv\Scripts\python scripts\smoke_test.py
```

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
