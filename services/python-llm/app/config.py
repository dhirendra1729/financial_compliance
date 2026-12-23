"""Configuration and strict air-gap startup invariants for the FastAPI LLM gateway."""

from __future__ import annotations

import ipaddress
import os
import socket
from functools import lru_cache
from typing import Literal
from urllib.parse import urlparse

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


EXTERNAL_API_KEY_ENVS = (
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
)

DEFAULT_DEV_INTERNAL_TOKEN = "dev-internal-token-change-me"


class AirGapViolationError(RuntimeError, ValueError):
    """Raised when AIRGAPPED startup invariants are violated."""


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    compliance_llm_mode: Literal["AIRGAPPED", "HYBRID_BYOK", "CLOUD"] = Field(
        default="AIRGAPPED",
        alias="COMPLIANCE_LLM_MODE",
    )
    compliance_allow_byok_override: bool = Field(
        default=False,
        alias="COMPLIANCE_ALLOW_BYOK_OVERRIDE",
    )
    llm_provider: str = Field(default="ollama", alias="LLM_PROVIDER")
    ollama_base_url: str = Field(
        default="http://127.0.0.1:11434",
        alias="OLLAMA_BASE_URL",
    )
    ollama_model: str = Field(default="qwen2.5:7b", alias="OLLAMA_MODEL")
    docling_artifacts_path: str = Field(
        default="./models/docling",
        alias="DOCLING_ARTIFACTS_PATH",
    )
    allowed_ingest_dir: str = Field(
        default="./ingest-uploads",
        alias="ALLOWED_INGEST_DIR",
    )
    internal_service_token: str = Field(
        default=DEFAULT_DEV_INTERNAL_TOKEN,
        alias="INTERNAL_SERVICE_TOKEN",
    )
    compliance_dev_profile: str = Field(
        default="LAPTOP_16GB",
        alias="COMPLIANCE_DEV_PROFILE",
    )
    ollama_keep_alive: str | int = Field(
        default=0,
        alias="OLLAMA_KEEP_ALIVE",
    )
    request_timeout_seconds: float = Field(default=60.0, alias="LLM_REQUEST_TIMEOUT_S")
    token_budget_per_call: int = Field(default=6000, alias="LLM_TOKEN_BUDGET")
    local_inference_concurrency: int = Field(
        default=1,
        ge=1,
        alias="LOCAL_INFERENCE_CONCURRENCY",
    )
    byok_inference_concurrency: int = Field(
        default=8,
        ge=1,
        alias="BYOK_INFERENCE_CONCURRENCY",
    )
    solver_timeout_seconds: float = Field(
        default=30.0,
        gt=0,
        alias="SOLVER_TIMEOUT_SECONDS",
    )
    max_upload_bytes: int = Field(
        default=20 * 1024 * 1024,
        ge=1,
        alias="MAX_UPLOAD_BYTES",
    )

    @model_validator(mode="after")
    def _validate_internal_service_token(self) -> "Settings":
        token = (self.internal_service_token or "").strip()
        if not token:
            raise ValueError("INTERNAL_SERVICE_TOKEN must not be blank")
        if (
            self.compliance_dev_profile != "LAPTOP_16GB"
            and token == DEFAULT_DEV_INTERNAL_TOKEN
        ):
            raise ValueError(
                "Non-dev profile forbids default INTERNAL_SERVICE_TOKEN placeholder"
            )
        return self

    def is_byok_permitted(self) -> bool:
        """Return True iff outbound BYOK LLM dispatch is allowed by deployment policy."""
        if self.compliance_llm_mode != "AIRGAPPED":
            return True
        return bool(self.compliance_allow_byok_override)

    def validate_airgap_invariants(self) -> None:
        """Fail fast at startup if AIRGAPPED mode allows external API env vars or non-dev token."""
        token = (self.internal_service_token or "").strip()
        if not token:
            raise AirGapViolationError("INTERNAL_SERVICE_TOKEN must not be blank")
        if (
            self.compliance_dev_profile != "LAPTOP_16GB"
            and token == DEFAULT_DEV_INTERNAL_TOKEN
        ):
            raise AirGapViolationError(
                "Non-dev profile forbids default INTERNAL_SERVICE_TOKEN placeholder"
            )

        if self.compliance_llm_mode != "AIRGAPPED":
            return

        if self.llm_provider.lower() != "ollama":
            raise AirGapViolationError(
                f"AIRGAPPED mode requires LLM_PROVIDER='ollama', got {self.llm_provider!r}"
            )

        for key_name in EXTERNAL_API_KEY_ENVS:
            val = os.environ.get(key_name, "").strip()
            if val:
                raise AirGapViolationError(
                    f"AIRGAPPED mode forbids setting external API key env var {key_name}"
                )

        parsed = urlparse(self.ollama_base_url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            raise AirGapViolationError(
                f"Invalid OLLAMA_BASE_URL in AIRGAPPED mode: {self.ollama_base_url!r}"
            )

        host = parsed.hostname.lower()
        if host in ("localhost", "127.0.0.1", "::1", "host.docker.internal", "ollama"):
            return

        try:
            ip_obj = ipaddress.ip_address(host)
            if ip_obj.is_loopback or ip_obj.is_private:
                return
            raise AirGapViolationError(
                f"AIRGAPPED mode forbids public IP for OLLAMA_BASE_URL: {host}"
            )
        except ValueError:
            pass

        # Resolve hostname and reject any non-private/non-loopback IP
        try:
            infos = socket.getaddrinfo(host, parsed.port or 11434, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise AirGapViolationError(
                f"AIRGAPPED mode cannot verify local OLLAMA_BASE_URL host {host!r}: {exc}"
            ) from exc

        for info in infos:
            addr = info[4][0]
            ip_obj = ipaddress.ip_address(addr)
            if not (ip_obj.is_loopback or ip_obj.is_private):
                raise AirGapViolationError(
                    f"AIRGAPPED mode forbids OLLAMA_BASE_URL resolving to public IP {addr}"
                )


@lru_cache
def get_settings() -> Settings:
    return Settings()

