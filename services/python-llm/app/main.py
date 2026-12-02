"""FastAPI entrypoint for the Code-as-Auditor Python LLM & PDF Ingestion Service."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.config import get_settings


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = get_settings()
    settings.validate_airgap_invariants()
    yield


app = FastAPI(
    title="Code-as-Auditor Python LLM & Ingestion Service",
    version="0.1.0",
    lifespan=lifespan,
)


@app.get("/v1/health")
async def health() -> dict[str, str]:
    settings = get_settings()
    return {
        "status": "ok",
        "service": "python-llm",
        "mode": settings.compliance_llm_mode,
        "provider": settings.llm_provider,
        "model": settings.ollama_model,
    }

