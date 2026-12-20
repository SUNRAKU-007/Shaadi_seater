"""Local dev server: runs the API + frontend against in-memory mocked AWS (moto).

Usage:
    .venv\\Scripts\\python.exe scripts\\local_dev.py

Does NOT touch any real AWS account or require AWS credentials.
"""

import json
import os
from pathlib import Path
import sys
import threading
import warnings

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("TABLE_NAME", "SeatingTable")
os.environ.setdefault("API_KEY", "dev-local-key")
os.environ.setdefault("CORS_ALLOW_ORIGIN", "http://127.0.0.1:8000,http://localhost:8000,http://localhost:3000")
os.environ.setdefault("STATE_MACHINE_ARN", "arn:aws:states:ap-south-1:000000000000:stateMachine:LocalOptimizer")
os.environ.setdefault("LOCAL_DEV", "true")
os.environ.setdefault("AWS_DEFAULT_REGION", "ap-south-1")
os.environ.setdefault("AWS_ACCESS_KEY_ID", "testing")
os.environ.setdefault("AWS_SECRET_ACCESS_KEY", "testing")
os.environ.setdefault("AWS_SECURITY_TOKEN", "testing")
os.environ.setdefault("AWS_SESSION_TOKEN", "testing")
os.environ.setdefault("AWS_EC2_METADATA_DISABLED", "true")

warnings.filterwarnings("ignore", category=DeprecationWarning)

import boto3  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402
from moto import mock_aws  # noqa: E402
import uvicorn  # noqa: E402

from src.lambdas import optimizer_handler  # noqa: E402
from src.main import create_app  # noqa: E402
from src.models.conflict import ConflictCreate  # noqa: E402
from src.models.guest import GuestCreate  # noqa: E402
from src.models.table import TableCreate  # noqa: E402
from src.repository import conflicts as conflicts_repo  # noqa: E402
from src.repository import guests as guests_repo  # noqa: E402
from src.repository import tables as tables_repo  # noqa: E402
from src.repository.dynamodb import clear_dynamodb_caches  # noqa: E402
from src.routes import arrangements as arr_routes  # noqa: E402


class _LocalStepFunctions:
    def start_execution(self, stateMachineArn: str, name: str, input: str) -> dict[str, str]:
        payload = json.loads(input)

        def _run() -> None:
            try:
                optimizer_handler.handler(payload)
            except Exception:
                pass  # handler already marks job FAILED in DynamoDB

        threading.Thread(target=_run, daemon=True).start()
        return {"executionArn": f"{stateMachineArn}:{name}"}


def _seed_sample_event(event_id: str) -> None:
    sample_tables = [
        TableCreate(table_id="t1", name="Warm Hearth 1", capacity=4, is_warm=True, wheelchair_slots=1),
        TableCreate(table_id="t2", name="Center Hall", capacity=4, is_warm=False, wheelchair_slots=1),
        TableCreate(table_id="t3", name="Doorway Table", capacity=4, is_warm=False, near_draught=True),
    ]
    for t in sample_tables:
        tables_repo.create_table(event_id, t)

    sample_guests = [
        GuestCreate(guest_id="g1", name="Dadi Sharma", household_id="sharma", age_group="senior", needs_warm=True, away_from_draught=True),
        GuestCreate(guest_id="g2", name="Dada Sharma", household_id="sharma", age_group="senior", needs_wheelchair_space=True, needs_warm=True),
        GuestCreate(guest_id="g3", name="Uncle Raj", household_id="raj", age_group="adult"),
        GuestCreate(guest_id="g4", name="Uncle Vikram", household_id="vikram", age_group="adult"),
        GuestCreate(guest_id="g5", name="Ananya", household_id="sharma", age_group="adult"),
        GuestCreate(guest_id="g6", name="Kabir", household_id="sharma", age_group="child"),
        GuestCreate(guest_id="g7", name="Meera", household_id="verma", age_group="adult"),
        GuestCreate(guest_id="g8", name="Rohan", household_id="verma", age_group="adult"),
    ]
    for g in sample_guests:
        guests_repo.create_guest(event_id, g)

    conflicts_repo.create_conflict(
        event_id, ConflictCreate(type="keep_apart", guest_a="g3", guest_b="g4")
    )
    conflicts_repo.create_conflict(
        event_id, ConflictCreate(type="keep_together", guest_a="g1", guest_b="g2")
    )


def main() -> None:
    clear_dynamodb_caches()
    with mock_aws():
        ddb = boto3.resource("dynamodb", region_name=os.environ["AWS_DEFAULT_REGION"])
        table = ddb.create_table(
            TableName=os.environ["TABLE_NAME"],
            KeySchema=[
                {"AttributeName": "PK", "KeyType": "HASH"},
                {"AttributeName": "SK", "KeyType": "RANGE"},
            ],
            AttributeDefinitions=[
                {"AttributeName": "PK", "AttributeType": "S"},
                {"AttributeName": "SK", "AttributeType": "S"},
            ],
            BillingMode="PAY_PER_REQUEST",
        )
        table.wait_until_exists()

        sample_event = "winter-wedding-1"
        _seed_sample_event(sample_event)

        arr_routes.get_stepfunctions_client = lambda: _LocalStepFunctions()

        app = create_app()
        dist_dir = ROOT / "frontend" / "dist"
        if not dist_dir.exists():
            raise RuntimeError(
                "frontend/dist not found. Run 'npm --prefix frontend run build' first."
            )

        from fastapi.responses import FileResponse

        @app.get("/", include_in_schema=False)
        def serve_index() -> FileResponse:
            return FileResponse(
                dist_dir / "index.html",
                headers={"Cache-Control": "no-store"},
            )

        app.mount("/", StaticFiles(directory=str(dist_dir)), name="frontend")

        print(f"Frontend:  http://127.0.0.1:8000/")
        print(f"API Docs:  http://127.0.0.1:8000/docs")
        print(f"Event ID:  {sample_event}")
        print(f"API Key:   {os.environ['API_KEY']}")
        uvicorn.run(app, host="127.0.0.1", port=8000, log_level="info")


if __name__ == "__main__":
    main()
