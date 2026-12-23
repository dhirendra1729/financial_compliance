"""Phase 0 Part B hardening tests for GAP-11 (concurrency, Z3 offload/timeout, multipart upload) & auth."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import time
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.gateway.dispatcher import DispatchContext
from app.ingestion.subprocess_docling import ExtractedDocument
import app.main as main_mod


TOKEN = "dev-internal-token-change-me"
INTERNAL_HEADERS = {"X-Internal-Service-Token": TOKEN}
BYOK_HEADERS = {
    **INTERNAL_HEADERS,
    "X-KFS-LLM-Mode": "BYOK_API",
    "X-KFS-BYOK-Dialect": "openai",
    "X-KFS-BYOK-Base-Url": "https://api.openai.com/v1",
    "X-KFS-BYOK-Model": "gpt-4o-mini",
    "X-KFS-BYOK-Api-Key": "sk-test-byok-concurrency",
}


def test_decoupled_semaphores_routing_and_non_blocking_byok(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert main_mod.acquire_inference_semaphore(DispatchContext(mode="LOCAL_OLLAMA")) is main_mod.LOCAL_INFERENCE_SEMAPHORE
    assert main_mod.acquire_inference_semaphore(DispatchContext(mode="BYOK_API")) is main_mod.BYOK_INFERENCE_SEMAPHORE
    assert main_mod.LOCAL_INFERENCE_SEMAPHORE._value == 1  # type: ignore[attr-defined]
    assert main_mod.BYOK_INFERENCE_SEMAPHORE._value == 8  # type: ignore[attr-defined]

    monkeypatch.setenv("COMPLIANCE_LLM_MODE", "CLOUD")
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", TOKEN)
    get_settings.cache_clear()

    def _fake_parse(**kwargs: Any) -> Any:
        from app.compiler.demo_parser import DemoParseResult

        return DemoParseResult(
            supported=True,
            unsupported_reason=None,
            reasoning_summary="BYOK parsed without waiting on local GPU lock",
            rule_ast={"op": "PRESENT", "nodeId": "p1", "fieldPath": "apr"},
            facts={"apr": 18.0},
            model_used="openai/gpt-4o-mini",
        )

    monkeypatch.setattr(main_mod, "parse_plain_english_demo", _fake_parse)

    async def _run() -> None:
        # Hold the local inference semaphore for the entire BYOK request
        async with main_mod.LOCAL_INFERENCE_SEMAPHORE:
            transport = httpx.ASGITransport(app=main_mod.app)
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
                resp = await asyncio.wait_for(
                    client.post(
                        "/v1/internal/demo/parse",
                        headers=BYOK_HEADERS,
                        json={"plainRuleText": "APR must not exceed 24 percent"},
                    ),
                    timeout=2.0,
                )
        assert resp.status_code == 200
        assert resp.json()["modelUsed"] == "openai/gpt-4o-mini"

    try:
        asyncio.run(_run())
    finally:
        get_settings.cache_clear()


def test_z3_verify_offloads_to_thread_without_blocking_event_loop(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def _slow_verify(**kwargs: Any) -> Any:
        from app.solver.z3_verifier import Z3VerifyResult

        time.sleep(0.25)
        return Z3VerifyResult(
            status="SAT",
            satisfiable=True,
            conflicting_rule_ids=[],
            witness_model={"apr": 18.0},
            regression_witness=None,
            detail="OK",
        )

    monkeypatch.setattr(main_mod, "verify_rules_consistency", _slow_verify)

    payload = {
        "rules": [
            {
                "ruleId": "R1",
                "ruleAst": {
                    "op": "DECIMAL_CMP",
                    "nodeId": "n1",
                    "leftFieldPath": "apr",
                    "operator": "LTE",
                    "rightLiteral": 24,
                },
            }
        ]
    }

    async def _run() -> tuple[httpx.Response, httpx.Response, float]:
        transport = httpx.ASGITransport(app=main_mod.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            verify_task = asyncio.create_task(
                client.post("/v1/internal/solver/verify", headers=INTERNAL_HEADERS, json=payload)
            )
            await asyncio.sleep(0.03)
            t0 = time.monotonic()
            health_resp = await client.get("/v1/health")
            health_elapsed = time.monotonic() - t0
            verify_resp = await verify_task
            return verify_resp, health_resp, health_elapsed

    verify_resp, health_resp, health_elapsed = asyncio.run(_run())
    assert health_resp.status_code == 200
    assert health_elapsed < 0.15, f"Event loop blocked by Z3 verify: health took {health_elapsed:.3f}s"
    assert verify_resp.status_code == 200
    assert verify_resp.json()["satisfiable"] is True


@pytest.mark.parametrize(
    ("endpoint", "target_fn", "payload"),
    [
        (
            "/v1/internal/solver/verify",
            "verify_rules_consistency",
            {
                "rules": [
                    {
                        "ruleId": "R1",
                        "ruleAst": {"op": "PRESENT", "nodeId": "p1", "fieldPath": "apr"},
                    }
                ]
            },
        ),
        (
            "/v1/internal/solver/remediate",
            "compute_maxsmt_remediation",
            {
                "rules": [
                    {
                        "ruleId": "R1",
                        "ruleAst": {"op": "PRESENT", "nodeId": "p1", "fieldPath": "apr"},
                    }
                ],
                "currentFacts": {"apr": 30},
            },
        ),
    ],
)
def test_z3_endpoints_return_504_solver_timeout(
    endpoint: str,
    target_fn: str,
    payload: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fast_timeout_settings = Settings(
        INTERNAL_SERVICE_TOKEN=TOKEN,
        SOLVER_TIMEOUT_SECONDS=0.05,
    )
    main_mod.app.dependency_overrides[get_settings] = lambda: fast_timeout_settings

    def _hanging_solver(**kwargs: Any) -> Any:
        time.sleep(0.5)
        raise AssertionError("Should have timed out before completing")

    monkeypatch.setattr(main_mod, target_fn, _hanging_solver)
    try:
        with TestClient(main_mod.app) as client:
            resp = client.post(endpoint, headers=INTERNAL_HEADERS, json=payload)
        assert resp.status_code == 504
        body = resp.json()
        assert body["error_code"] == "SOLVER_TIMEOUT"
    finally:
        main_mod.app.dependency_overrides.clear()


def test_extract_upload_auth_401_and_constant_time_compare(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    compare_calls: list[tuple[bytes, bytes]] = []
    real_compare = hmac.compare_digest

    def _spy_compare(a: Any, b: Any) -> bool:
        compare_calls.append((a, b))
        return real_compare(a, b)

    monkeypatch.setattr(main_mod.hmac, "compare_digest", _spy_compare)

    with TestClient(main_mod.app) as client:
        missing = client.post(
            "/internal/v1/documents/extract-upload",
            files={"file": ("kfs.txt", b"APR 18%", "text/plain")},
        )
        wrong = client.post(
            "/internal/v1/documents/extract-upload",
            headers={"X-Internal-Service-Token": "wrong-token"},
            files={"file": ("kfs.txt", b"APR 18%", "text/plain")},
        )

    assert missing.status_code == 401
    assert wrong.status_code == 401
    assert len(compare_calls) >= 1


def test_extract_upload_valid_txt_and_pdf_sanitizes_basename_and_cleans_temp_file(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    allowed_dir = tmp_path / "uploads"
    allowed_dir.mkdir()
    test_settings = Settings(
        INTERNAL_SERVICE_TOKEN=TOKEN,
        ALLOWED_INGEST_DIR=str(allowed_dir),
        MAX_UPLOAD_BYTES=1024 * 1024,
    )
    main_mod.app.dependency_overrides[get_settings] = lambda: test_settings

    # 1. Valid .txt upload with traversal filename
    txt_payload = b"Key Fact Statement: APR 17.5%, Sanctioned Amount Rs 100000."
    try:
        with TestClient(main_mod.app) as client:
            r_txt = client.post(
                "/internal/v1/documents/extract-upload",
                headers=INTERNAL_HEADERS,
                files={"file": ("../../evil/subdir/my_kfs.txt", txt_payload, "text/plain")},
                data={"document_id": "doc-txt-1", "max_chars": "200"},
            )
        assert r_txt.status_code == 200, r_txt.text
        body = r_txt.json()
        assert body["documentId"] == "doc-txt-1"
        assert body["filename"] == "my_kfs.txt"
        assert body["sourceType"] == "text"
        assert body["sha256"] == hashlib.sha256(txt_payload).hexdigest()
        assert "APR 17.5%" in body["markdownText"]
        assert list(allowed_dir.glob("upload_*")) == []

        # 2. Valid minimal %PDF-1.4 payload with Docling mocked
        pdf_payload = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"
        captured_paths: list[str] = []

        def _fake_extract(**kwargs: Any) -> ExtractedDocument:
            captured_paths.append(str(kwargs.get("file_path")))
            return ExtractedDocument(
                source_type="pdf",
                markdown_text="Extracted KFS PDF text: APR 18.2%",
                char_count=33,
                page_count=1,
                extraction_backend="mock-docling",
                ipi_flags=[],
            )

        monkeypatch.setattr(main_mod, "extract_document", _fake_extract)

        with TestClient(main_mod.app) as client:
            r_pdf = client.post(
                "/internal/v1/documents/extract-upload",
                headers=INTERNAL_HEADERS,
                files={"file": ("..\\..\\win\\kfs_doc.pdf", pdf_payload, "application/pdf")},
                data={"document_id": "doc-pdf-1"},
            )
        assert r_pdf.status_code == 200, r_pdf.text
        pdf_body = r_pdf.json()
        assert pdf_body["filename"] == "kfs_doc.pdf"
        assert pdf_body["sourceType"] == "pdf"
        assert pdf_body["extractionBackend"] == "mock-docling"
        assert pdf_body["sha256"] == hashlib.sha256(pdf_payload).hexdigest()
        assert len(captured_paths) == 1
        assert not Path(captured_paths[0]).exists(), "Temporary upload file must be deleted after extraction"
        assert list(allowed_dir.glob("upload_*")) == []
    finally:
        main_mod.app.dependency_overrides.clear()


def test_extract_upload_rejects_bad_pdf_magic_unsupported_ext_and_oversized_payload(
    tmp_path: Path,
) -> None:
    allowed_dir = tmp_path / "uploads"
    allowed_dir.mkdir()
    small_settings = Settings(
        INTERNAL_SERVICE_TOKEN=TOKEN,
        ALLOWED_INGEST_DIR=str(allowed_dir),
        MAX_UPLOAD_BYTES=64,
    )
    main_mod.app.dependency_overrides[get_settings] = lambda: small_settings

    try:
        with TestClient(main_mod.app) as client:
            bad_magic = client.post(
                "/internal/v1/documents/extract-upload",
                headers=INTERNAL_HEADERS,
                files={"file": ("fake.pdf", b"NOT_A_PDF_HEADER", "application/pdf")},
            )
            assert bad_magic.status_code == 400
            assert bad_magic.json()["error_code"] == "INVALID_PDF_MAGIC"

            bad_ext = client.post(
                "/internal/v1/documents/extract-upload",
                headers=INTERNAL_HEADERS,
                files={"file": ("notes.docx", b"PK\x03\x04", "application/octet-stream")},
            )
            assert bad_ext.status_code == 400
            assert bad_ext.json()["error_code"] == "UNSUPPORTED_FILE_TYPE"

            too_large = client.post(
                "/internal/v1/documents/extract-upload",
                headers=INTERNAL_HEADERS,
                files={"file": ("big.txt", b"A" * 128, "text/plain")},
            )
            assert too_large.status_code == 413
            assert too_large.json()["error_code"] == "UPLOAD_TOO_LARGE"

        assert list(allowed_dir.glob("upload_*")) == []
    finally:
        main_mod.app.dependency_overrides.clear()


def test_extract_upload_cleans_temp_file_when_extraction_raises(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    allowed_dir = tmp_path / "uploads"
    allowed_dir.mkdir()
    test_settings = Settings(
        INTERNAL_SERVICE_TOKEN=TOKEN,
        ALLOWED_INGEST_DIR=str(allowed_dir),
    )
    main_mod.app.dependency_overrides[get_settings] = lambda: test_settings

    def _exploding_extract(**kwargs: Any) -> Any:
        raise RuntimeError("Docling crashed")

    monkeypatch.setattr(main_mod, "extract_document", _exploding_extract)
    try:
        with TestClient(main_mod.app, raise_server_exceptions=False) as client:
            resp = client.post(
                "/internal/v1/documents/extract-upload",
                headers=INTERNAL_HEADERS,
                files={"file": ("kfs.txt", b"Hello KFS", "text/plain")},
            )
        assert resp.status_code == 500
        assert list(allowed_dir.glob("upload_*")) == []
    finally:
        main_mod.app.dependency_overrides.clear()


def test_parse_multipart_upload_rejects_crlf_duplicates_and_bad_cte() -> None:
    boundary = "----kfs-test-boundary"
    ct = f"multipart/form-data; boundary={boundary}"
    single_file_body = (
        f"--{boundary}\r\n"
        'Content-Disposition: form-data; name="file"; filename="kfs\x01\x7f.txt"\r\n'
        "Content-Type: text/plain\r\n\r\n"
        "APR 18%\r\n"
        f"--{boundary}--\r\n"
    ).encode("utf-8")

    fname, data, _, _ = main_mod._parse_multipart_upload(ct, single_file_body)
    assert fname == "kfs.txt"
    assert data == b"APR 18%"

    with pytest.raises(ValueError, match="CR or LF"):
        main_mod._parse_multipart_upload(f"{ct}\r\nX-Injected: 1", single_file_body)

    with pytest.raises(ValueError, match="boundary"):
        main_mod._parse_multipart_upload("multipart/form-data; boundary=" + ("b" * 201), single_file_body)

    duplicate_body = (
        f"--{boundary}\r\n"
        'Content-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\n'
        "one\r\n"
        f"--{boundary}\r\n"
        'Content-Disposition: form-data; name="file"; filename="b.txt"\r\n\r\n'
        "two\r\n"
        f"--{boundary}--\r\n"
    ).encode("utf-8")
    with pytest.raises(ValueError, match="Duplicate"):
        main_mod._parse_multipart_upload(ct, duplicate_body)

    bad_cte_body = (
        f"--{boundary}\r\n"
        'Content-Disposition: form-data; name="file"; filename="a.txt"\r\n'
        "Content-Transfer-Encoding: base64\r\n\r\n"
        "QVBSIDE4JQ==\r\n"
        f"--{boundary}--\r\n"
    ).encode("utf-8")
    with pytest.raises(ValueError, match="Content-Transfer-Encoding"):
        main_mod._parse_multipart_upload(ct, bad_cte_body)
