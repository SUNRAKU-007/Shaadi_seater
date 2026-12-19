from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from mangum import Mangum

from src.config import get_settings
from src.errors import register_exception_handlers
from src.routes import arrangements, conflicts, guests, jobs, tables


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Shaadi Seating Solver API",
        version="0.1.0",
        docs_url="/docs" if settings.local_dev else None,
        redoc_url="/redoc" if settings.local_dev else None,
        openapi_url="/openapi.json" if settings.local_dev else None,
    )
    register_exception_handlers(app)

    origins = [o.strip() for o in settings.cors_allow_origin.split(",") if o.strip()]
    if settings.local_dev and origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=origins,
            allow_credentials=False,
            allow_methods=["*"],
            allow_headers=["content-type", "x-api-key"],
        )

    @app.get("/health", tags=["health"])
    def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(guests.router)
    app.include_router(tables.router)
    app.include_router(conflicts.router)
    app.include_router(arrangements.router)
    app.include_router(jobs.router)
    return app


app = create_app()
handler = Mangum(app, lifespan="off")
