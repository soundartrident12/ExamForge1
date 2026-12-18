from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import AliasChoices, Field, field_validator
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
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    max_upload_mb: int = 25
    max_pdf_pages: int = 300
    # Accept the documented STORAGE_ROOT name while keeping STORAGE_DIR working
    # for existing deployments and tests.
    storage_dir: str = Field(
        default="storage",
        validation_alias=AliasChoices("STORAGE_ROOT", "STORAGE_DIR", "storage_dir"),
    )
    default_institution_name: str = "University Examination Cell"
    default_exam_title: str = "End Semester Examination"

    # --------------------------------------------------------------- auth
    auth_session_days: int = 7
    auth_cookie_name: str = "examforge_session"
    auth_cookie_secure: bool = False
    auth_cookie_samesite: str = "lax"

    # ------------------------------------------------------------- database
    database_url: str = (
        "postgresql+asyncpg://qp_user:qp_pass@localhost:5432/question_paper_db"
    )

    # ------------------------------------------------------------ OpenRouter
    openrouter_api_key: str = ""
    openrouter_base_url: str = "https://openrouter.ai/api/v1"
    openrouter_model: str = "nvidia/nemotron-3.5-super-vl:free"
    openrouter_fallback_models: str = (
        "nvidia/nemotron-3.5-lightning:free,"
        "google/gemma-4-31b-it:free,"
        "google/gemma-4-26b-a4b-it:free"
    )
    openrouter_http_referer: str = "http://localhost:3000"
    openrouter_app_title: str = "Automated Question Paper Generator"

    # ----------------------------------------------------------------- Groq
    # Optional secondary provider. Groq exposes an OpenAI-compatible endpoint,
    # so no extra SDK is required. Leave the key empty to disable it.
    groq_api_key: str = ""
    groq_base_url: str = "https://api.groq.com/openai/v1"
    groq_model: str = "openai/gpt-oss-20b"
    groq_fallback_models: str = ""

    # ---------------------------------------------------------------- AI
    ai_mode: Literal["openrouter", "mock"] = "openrouter"
    ai_temperature: float = Field(default=0.2, ge=0.0, le=1.5)
    ai_max_retries: int = Field(default=3, ge=1, le=6)
    ai_timeout_seconds: int = Field(default=240, ge=30, le=900)
    # Reasoning models count their hidden reasoning against this budget. 6k was
    # too small: a single unit exhausted it before emitting any JSON.
    ai_max_tokens: int = Field(default=32000, ge=1000, le=64000)
    ai_max_unit_chars: int = Field(default=24000, ge=3000)
    ai_structured_output_method: Literal[
        "json_mode", "json_schema", "function_calling", "parser"
    ] = "json_mode"
    # Reasoning is disabled by default for reliable JSON. Dynamic routers such
    # as `openrouter/free` ignore this setting, so pin a concrete model above.
    ai_reasoning_effort: Literal[
        "none", "minimal", "low", "medium", "high"
    ] = "none"
    # 0 means "use ai_reasoning_effort"; a positive value sends reasoning.max_tokens.
    ai_reasoning_max_tokens: int = Field(default=0, ge=0, le=32000)
    ai_retry_backoff_seconds: float = 2.0

    # ------------------------------------------------------------ TTS Settings
    tts_provider_order: str = "edge_tts,gtts,pyttsx3"
    tts_timeout: int = Field(default=120, ge=30, le=300)
    tts_max_retries: int = Field(default=2, ge=0, le=5)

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
    def syllabus_upload_dir(self) -> Path:
        """Original uploaded syllabus PDFs."""
        return self.upload_dir / "syllabus"

    @property
    def question_paper_dir(self) -> Path:
        """Generated question paper PDFs and Word documents."""
        return self.generated_dir / "question_papers"

    @property
    def answer_key_dir(self) -> Path:
        """Generated answer key PDFs."""
        return self.generated_dir / "answer_keys"

    @property
    def storage_subdirectories(self) -> tuple[Path, ...]:
        return (
            self.syllabus_upload_dir,
            self.question_paper_dir,
            self.answer_key_dir,
        )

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

    @property
    def groq_models(self) -> list[str]:
        models = [self.groq_model]
        for model in self.groq_fallback_models.split(","):
            model = model.strip()
            if model and model not in models:
                models.append(model)
        return models

    @property
    def groq_configured(self) -> bool:
        key = self.groq_api_key.strip()
        return bool(key) and key != "your_groq_api_key_here"

    @property
    def any_provider_configured(self) -> bool:
        return self.openrouter_configured or self.groq_configured

    def ensure_directories(self) -> None:
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.generated_dir.mkdir(parents=True, exist_ok=True)
        for directory in self.storage_subdirectories:
            directory.mkdir(parents=True, exist_ok=True)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
