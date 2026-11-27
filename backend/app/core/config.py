from pathlib import Path

from pydantic import AnyHttpUrl, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[2] / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        env_ignore_empty=True,
        hide_input_in_errors=True,
    )

    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]
    staff_portal_url: AnyHttpUrl = AnyHttpUrl("http://127.0.0.1:5173/")
    supabase_url: AnyHttpUrl | None = None
    supabase_publishable_key: SecretStr | None = None
    supabase_secret_key: SecretStr | None = None
    razorpay_key_id: str | None = None
    razorpay_key_secret: SecretStr | None = None
    razorpay_webhook_secret: SecretStr | None = None
    ai_voice_api_key: SecretStr | None = None
    expo_push_enabled: bool = False
    expo_push_access_token: SecretStr | None = None
    upstream_timeout_seconds: float = Field(default=10, gt=0, le=60)
