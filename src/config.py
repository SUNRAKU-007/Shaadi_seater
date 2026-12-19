from dataclasses import dataclass
import os


@dataclass(frozen=True)
class Settings:
    table_name: str
    api_key: str
    cors_allow_origin: str
    state_machine_arn: str
    log_level: str
    local_dev: bool


def get_settings() -> Settings:
    return Settings(
        table_name=os.environ.get("TABLE_NAME", "SeatingTable"),
        api_key=os.environ.get("API_KEY", ""),
        cors_allow_origin=os.environ.get("CORS_ALLOW_ORIGIN", ""),
        state_machine_arn=os.environ.get("STATE_MACHINE_ARN", ""),
        log_level=os.environ.get("LOG_LEVEL", "INFO").upper(),
        local_dev=os.environ.get("LOCAL_DEV", "false").strip().lower() == "true",
    )
