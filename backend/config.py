from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent


class Settings(BaseSettings):
    """Application configuration loaded from environment variables / .env."""

    model_config = SettingsConfigDict(
        env_file=BASE_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # ------------------------------------------------------------------ app
    app_name: str = "Automated Question Paper Generator"
    cors_origins: str = "http://localhost:3000"
    max_upload_mb: int = 25
    max_pdf_pages: int = 300
    storage_dir: str = "storage"
    default_institution_name: str = "University Examination Cell"
    default_exam_title: str = "End Semester Examination"

    # ------------------------------------------------------------- database
    database_url: str = (
        "postgresql+asyncpg://qp_user:qp_pass@localhost:5432/question_paper_db"
    )

    # ------------------------------------------------------------ OpenRouter
    openrouter_api_key: str = ""
    openrouter_base_url: str = "https://openrouter.ai/api/v1"
    openrouter_model: str = "google/gemma-4-31b-it:free"
    openrouter_fallback_models: str = "baidu/ernie-5.5-flash-preview:free"
    openrouter_http_referer: str = "http://localhost:3000"
    openrouter_app_title: str = "Automated Question Paper Generator"

    # ---------------------------------------------------------------- AI
    ai_mode: Literal["openrouter", "mock"] = "openrouter"
    ai_temperature: float = Field(default=0.2, ge=0.0, le=1.5)
    ai_max_retries: int = Field(default=3, ge=1, le=6)
    ai_timeout_seconds: int = Field(default=240, ge=30, le=900)
    ai_max_tokens: int = Field(default=6000, ge=1000, le=32000)
    ai_max_unit_chars: int = Field(default=24000, ge=3000)
    ai_structured_output_method: Literal[
        "json_mode", "json_schema", "function_calling", "parser"
    ] = "json_mode"
    ai_retry_backoff_seconds: float = 2.0

    @field_validator("openrouter_api_key")
    @classmethod
    def _strip_key(cls, value: str) -> str:
        return value.strip()

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def storage_path(self) -> Path:
        path = Path(self.storage_dir)
        if not path.is_absolute():
            path = BASE_DIR / path
        return path

    @property
    def upload_dir(self) -> Path:
        return self.storage_path / "uploads"

    @property
    def generated_dir(self) -> Path:
        return self.storage_path / "generated"

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    @property
    def openrouter_models(self) -> list[str]:
        models = [self.openrouter_model]
        for model in self.openrouter_fallback_models.split(","):
            model = model.strip()
            if model and model not in models:
                models.append(model)
        return models

    @property
    def openrouter_configured(self) -> bool:
        key = self.openrouter_api_key.strip()
        return bool(key) and key != "your_openrouter_api_key_here"

    def ensure_directories(self) -> None:
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.generated_dir.mkdir(parents=True, exist_ok=True)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
