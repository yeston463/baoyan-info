from __future__ import annotations

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    app_base_url: str = "http://localhost:3000"
    api_base_url: str = "http://localhost:8000"
    database_url: str = "sqlite:///./baoyan_dev.sqlite3"
    redis_url: str = "redis://localhost:6379/0"
    object_storage_endpoint: str = "http://localhost:9000"
    object_storage_bucket: str = "baoyan-source-snapshots"
    object_storage_access_key: str = "change-me"
    object_storage_secret_key: str = "change-me"
    session_secret: str = "dev-only-change-before-production-000000"
    email_from: str = "no-reply@example.com"
    smtp_host: str = "localhost"
    smtp_port: int = 1025
    smtp_user: str = ""
    smtp_password: str = ""
    tz: str = "Asia/Shanghai"

    # 开发与测试可控参数；生产环境必须关闭 expose_dev_login_code
    expose_dev_login_code: bool = True
    login_code_ttl_seconds: int = 600
    login_code_cooldown_seconds: int = 60
    login_code_max_attempts: int = 5
    session_ttl_days: int = 30
    session_cookie_name: str = "baoyan_session"
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    @property
    def is_production(self) -> bool:
        return self.app_env.lower() == "production"

    @property
    def allowed_origins(self) -> list[str]:
        return [item.strip() for item in self.cors_origins.split(",") if item.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
