"""FastAPI entrypoint for the Code-as-Auditor Python LLM & Ingestion Service."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import tempfile
from contextlib import asynccontextmanager
from email.parser import BytesParser
from email.policy import default as email_default_policy
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import Any, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator

from app.agent.planner import (
    AgentStepRequest,
    AgentStepResponse,
    plan_agent_step,
)
from app.compiler.clause_segmenter import segment_clauses
from app.compiler.demo_parser import parse_plain_english_demo
from app.compiler.irac_compiler import CompiledClauseArtifact, compile_clause_with_repair
from app.compiler.metrics_scorer import score_compiled_clauses
from app.config import Settings, get_settings
from app.extractor.span_extractor import (
    MAX_SCHEMA_JSON_BYTES,
    InvalidFactSchemaError,
    extract_verified_document_facts,
    parse_and_validate_fact_schema,
)
from app.gateway.dispatcher import (
    DispatchContext,
    LlmGatewayError,
    LlmMode,
    ProviderDialect,
    assert_byok_permitted,
    configure_safe_loggers,
    test_byok_connection,
)
from app.ingestion.subprocess_docling import (
    InvalidFilePathError,
    extract_document,
    resolve_allowed_ingest_path,
)
from app.rag.qa_synthesizer import RetrievedChunkInput, synthesize_grounded_answer
from app.solver.z3_verifier import (
    RuleAstSpec,
    compute_maxsmt_remediation,
    verify_rules_consistency,
)

# Decoupled inference semaphores (GAP-11):
# - LOCAL_INFERENCE_SEMAPHORE serializes local GPU/VRAM Ollama + Docling allocations (default 1).
# - BYOK_INFERENCE_SEMAPHORE allows concurrent outbound cloud BYOK calls (default 8).
_boot_settings = get_settings()
LOCAL_INFERENCE_SEMAPHORE = asyncio.Semaphore(_boot_settings.local_inference_concurrency)
BYOK_INFERENCE_SEMAPHORE = asyncio.Semaphore(_boot_settings.byok_inference_concurrency)
# Bound concurrent upload buffering/parsing so parallel 20 MiB uploads cannot exhaust RSS.
UPLOAD_PARSE_SEMAPHORE = asyncio.Semaphore(4)

# Multipart framing overhead allowance on top of settings.max_upload_bytes.
_MULTIPART_OVERHEAD_BYTES = 64 * 1024
_MAX_BOUNDARY_LENGTH = 200
_ALLOWED_UPLOAD_EXTENSIONS = {".pdf": "pdf", ".txt": "text"}
_ALLOWED_TRANSFER_ENCODINGS = {"", "binary", "8bit", "7bit"}
_PDF_MAGIC_PREFIX = b"%PDF-"


def acquire_inference_semaphore(ctx: DispatchContext) -> asyncio.Semaphore:
    """Return the semaphore matching the dispatch mode so BYOK never blocks behind local GPU."""
    if ctx.mode == "BYOK_API":
        return BYOK_INFERENCE_SEMAPHORE
    return LOCAL_INFERENCE_SEMAPHORE


class IngestRegulationRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    rule_id: str = Field(alias="ruleId")
    issuer: str
    jurisdiction: str
    domain_pack: str = Field(default="GENERAL", alias="domainPack")
    title: str
    citation_ref: str = Field(default="UNSPECIFIED", alias="citationRef")
    source_type: str = Field(default="text", alias="sourceType")
    raw_content: str | None = Field(default=None, alias="rawContent")
    file_path: str | None = Field(default=None, alias="filePath")


class CompiledClauseResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    clauseId: str
    citationRef: str
    sourceText: str
    applicabilityAst: dict[str, Any]
    ruleAst: dict[str, Any]
    astSha256: str
    deoGenFixtures: list[dict[str, Any]]
    citationEdges: list[dict[str, str]]


class CompileMetricsResponse(BaseModel):
    totalClauses: int
    schemaValidRate: float
    boundaryFixturePassRate: float
    astRoundTripRate: float
    citationGroundednessRate: float
    humanEditDistanceRatio: float


class IngestRegulationResponse(BaseModel):
    status: str
    modelUsed: str
    parsedText: str
    clauses: list[CompiledClauseResponse]
    metrics: CompileMetricsResponse


class AuditDocumentInput(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    doc_kind: str = Field(default="KFS", alias="docKind")
    source_type: str = Field(default="pdf", alias="sourceType")
    raw_content: str | None = Field(default=None, alias="rawContent")
    file_path: str | None = Field(default=None, alias="filePath")


class AuditExtractRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    company_id: str = Field(alias="companyId")
    documents: list[AuditDocumentInput] = Field(min_length=1)
    fact_schema: dict[str, Any] | None = Field(default=None, alias="factSchema")


class AuditExtractResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    docSha256: str
    ipiFlags: list[str]
    parsedText: str
    facts: dict[str, Any]
    verifiedQuotes: dict[str, str]
    unverifiedFields: list[str]
    missingFields: list[str]
    modelUsed: str
    schemaFieldsUsed: list[str] | None = None
    chunksProcessed: int = 1
    truncated: bool = False


def require_internal_token(
    x_internal_service_token: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> None:
    if not x_internal_service_token or not hmac.compare_digest(
        x_internal_service_token.encode("utf-8"),
        settings.internal_service_token.encode("utf-8"),
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing X-Internal-Service-Token",
        )


def resolve_dispatch_context(
    x_kfs_llm_mode: str | None = Header(default=None),
    x_kfs_byok_dialect: str | None = Header(default=None),
    x_kfs_byok_provider: str | None = Header(default=None),
    x_kfs_byok_base_url: str | None = Header(default=None),
    x_kfs_byok_model: str | None = Header(default=None),
    x_kfs_byok_api_key: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> DispatchContext:
    raw_mode = (x_kfs_llm_mode or "LOCAL_OLLAMA").strip().upper()
    mode: LlmMode = "BYOK_API" if raw_mode == "BYOK_API" else "LOCAL_OLLAMA"
    if mode == "LOCAL_OLLAMA":
        return DispatchContext(mode="LOCAL_OLLAMA")

    effective_settings = settings if isinstance(settings, Settings) else get_settings()
    assert_byok_permitted(effective_settings)

    # Java PythonLlmClientConfig emits X-Kfs-Byok-Dialect; accept X-Kfs-Byok-Provider as fallback.
    raw_dialect = (x_kfs_byok_dialect or x_kfs_byok_provider or "openai_compatible").strip().lower()
    dialect: ProviderDialect = (
        raw_dialect  # type: ignore[assignment]
        if raw_dialect in ("openai", "anthropic", "gemini", "openai_compatible")
        else "openai_compatible"
    )
    secret = SecretStr(x_kfs_byok_api_key.strip()) if x_kfs_byok_api_key else None
    return DispatchContext(
        mode="BYOK_API",
        provider_dialect=dialect,
        base_url=x_kfs_byok_base_url,
        model_id=x_kfs_byok_model,
        api_key=secret,
    )


@asynccontextmanager
async def lifespan(_: FastAPI):
    configure_safe_loggers()
    settings = get_settings()
    settings.validate_airgap_invariants()
    yield


app = FastAPI(
    title="Code-as-Auditor Python LLM & Ingestion Service",
    version="0.1.0",
    lifespan=lifespan,
)


@app.exception_handler(RequestValidationError)
async def _safe_validation_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    """Redact submitted values so API keys never echo in 422 validation errors (EV-016)."""
    safe_errors = [
        {"loc": err.get("loc"), "msg": err.get("msg"), "type": err.get("type")}
        for err in exc.errors()
    ]
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content={"detail": "Request validation failed", "errors": safe_errors},
    )


@app.exception_handler(LlmGatewayError)
async def _gateway_error_handler(_: Request, exc: LlmGatewayError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error_code": exc.error_code,
            "detail": exc.safe_message,
            "request_id": exc.request_id,
        },
    )


@app.exception_handler(InvalidFilePathError)
async def _invalid_file_path_handler(_: Request, exc: InvalidFilePathError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_400_BAD_REQUEST,
        content={
            "error_code": "INVALID_FILE_PATH",
            "detail": str(exc),
        },
    )


@app.exception_handler(InvalidFactSchemaError)
async def _invalid_fact_schema_handler(_: Request, exc: InvalidFactSchemaError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_400_BAD_REQUEST,
        content={
            "error_code": "INVALID_FACT_SCHEMA",
            "detail": str(exc),
        },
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


def _compile_clauses_sync(
    *,
    req: IngestRegulationRequest,
    settings: Settings,
    instructor_client: Any | None = None,
    dispatch_context: DispatchContext | None = None,
) -> tuple[str, list[CompiledClauseArtifact]]:
    extracted = extract_document(
        source_type=req.source_type,
        raw_content=req.raw_content,
        file_path=req.file_path,
        artifacts_path=settings.docling_artifacts_path,
        allowed_ingest_dir=settings.allowed_ingest_dir,
    )
    clauses = segment_clauses(extracted.markdown_text, default_citation_ref=req.citation_ref)
    if not clauses:
        raise ValueError("Extracted regulatory document produced zero clauses")

    artifacts = [
        compile_clause_with_repair(
            clause,
            jurisdiction=req.jurisdiction,
            title=req.title,
            settings=settings,
            instructor_client=instructor_client,
            unload_after=(idx == len(clauses) - 1),
            dispatch_context=dispatch_context,
        )
        for idx, clause in enumerate(clauses)
    ]
    return extracted.markdown_text, artifacts


@app.post(
    "/v1/internal/ingest-regulation",
    response_model=IngestRegulationResponse,
    dependencies=[Depends(require_internal_token)],
)
async def ingest_regulation(
    req: IngestRegulationRequest,
    settings: Settings = Depends(get_settings),
    dispatch_ctx: DispatchContext = Depends(resolve_dispatch_context),
) -> IngestRegulationResponse:
    async with acquire_inference_semaphore(dispatch_ctx):
        kwargs: dict[str, Any] = {"req": req, "settings": settings}
        if dispatch_ctx.mode == "BYOK_API":
            kwargs["dispatch_context"] = dispatch_ctx
        parsed_text, artifacts = await asyncio.to_thread(_compile_clauses_sync, **kwargs)

    scorecard = score_compiled_clauses(artifacts)
    used_model = (
        f"{dispatch_ctx.provider_dialect}/{dispatch_ctx.model_id or 'default'}"
        if dispatch_ctx.mode == "BYOK_API"
        else settings.ollama_model
    )
    return IngestRegulationResponse(
        status="REVIEW_PENDING",
        modelUsed=used_model,
        parsedText=parsed_text,
        clauses=[
            CompiledClauseResponse(
                clauseId=a.clause_id,
                citationRef=a.citation_ref,
                sourceText=a.source_text,
                applicabilityAst=a.applicability_ast,
                ruleAst=a.rule_ast,
                astSha256=a.ast_sha256,
                deoGenFixtures=a.deo_gen_fixtures,
                citationEdges=a.citation_edges,
            )
            for a in artifacts
        ],
        metrics=CompileMetricsResponse(
            totalClauses=scorecard.total_clauses,
            schemaValidRate=scorecard.schema_valid_rate,
            boundaryFixturePassRate=scorecard.boundary_fixture_pass_rate,
            astRoundTripRate=scorecard.ast_round_trip_rate,
            citationGroundednessRate=scorecard.citation_groundedness_rate,
            humanEditDistanceRatio=scorecard.human_edit_distance_ratio,
        ),
    )


def _extract_audit_docs_sync(
    documents: list[AuditDocumentInput],
    settings: Settings,
) -> tuple[str, list[str], str]:
    hasher = hashlib.sha256()
    ipi_flags: list[str] = []
    sections: list[str] = []

    for doc in documents:
        if doc.file_path:
            p = resolve_allowed_ingest_path(doc.file_path, settings.allowed_ingest_dir)
            if p.exists():
                hasher.update(p.read_bytes())
        elif doc.raw_content:
            hasher.update(doc.raw_content.encode("utf-8"))

        extracted = extract_document(
            source_type=doc.source_type,
            raw_content=doc.raw_content,
            file_path=doc.file_path,
            artifacts_path=settings.docling_artifacts_path,
            allowed_ingest_dir=settings.allowed_ingest_dir,
        )
        for flag in extracted.ipi_flags:
            ipi_flags.append(f"{doc.doc_kind}:{flag}")
        sections.append(f"=== {doc.doc_kind} ===\n{extracted.markdown_text}")

    return hasher.hexdigest(), sorted(set(ipi_flags)), "\n\n".join(sections)


@app.post(
    "/v1/internal/audit-extract",
    response_model=AuditExtractResponse,
    dependencies=[Depends(require_internal_token)],
)
async def audit_extract(
    req: AuditExtractRequest,
    settings: Settings = Depends(get_settings),
    dispatch_ctx: DispatchContext = Depends(resolve_dispatch_context),
) -> AuditExtractResponse:
    if req.fact_schema is not None:
        parse_and_validate_fact_schema(req.fact_schema)

    async with acquire_inference_semaphore(dispatch_ctx):
        doc_sha256, ipi_flags, combined_text = await asyncio.to_thread(
            _extract_audit_docs_sync, req.documents, settings
        )
        extract_kwargs: dict[str, Any] = {
            "raw_document_text": combined_text,
            "settings": settings,
            "unload_after": True,
        }
        if dispatch_ctx.mode == "BYOK_API":
            extract_kwargs["dispatch_context"] = dispatch_ctx
        if req.fact_schema is not None:
            extract_kwargs["fact_schema"] = req.fact_schema
        verified = await extract_verified_document_facts(**extract_kwargs)

    return AuditExtractResponse(
        docSha256=doc_sha256,
        ipiFlags=ipi_flags,
        parsedText=combined_text,
        facts=verified.facts,
        verifiedQuotes=verified.verified_quotes,
        unverifiedFields=verified.unverified_fields,
        missingFields=verified.missing_fields,
        modelUsed=verified.model_used or settings.ollama_model,
        schemaFieldsUsed=verified.schema_fields_used,
        chunksProcessed=verified.chunks_processed,
        truncated=verified.truncated,
    )


class SolverRuleAstInput(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    rule_id: str = Field(alias="ruleId")
    version_num: int = Field(default=1, alias="versionNum")
    jurisdiction: str | None = None
    applicability_ast: dict[str, Any] | None = Field(default=None, alias="applicabilityAst")
    rule_ast: dict[str, Any] = Field(alias="ruleAst")


class SolverVerifyRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    rules: list[SolverRuleAstInput] = Field(min_length=1)
    baseline_rules: list[SolverRuleAstInput] | None = Field(default=None, alias="baselineRules")
    assume_applicable: bool = Field(default=True, alias="assumeApplicable")


class SolverVerifyResponse(BaseModel):
    status: str
    satisfiable: bool
    conflictingRuleIds: list[str]
    witnessModel: dict[str, Any]
    regressionWitness: dict[str, Any] | None = None
    detail: str
    solverCoverage: str = "EXACT"
    overApproximatedOps: list[str] = Field(default_factory=list)


class SolverRemediateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    rules: list[SolverRuleAstInput] = Field(min_length=1)
    current_facts: dict[str, Any] = Field(alias="currentFacts")
    immutable_fields: list[str] = Field(default_factory=list, alias="immutableFields")


class SolverRemediateResponse(BaseModel):
    status: str
    recommendedChanges: dict[str, dict[str, Any]]
    remediatedFacts: dict[str, Any]
    detail: str
    solverCoverage: str = "EXACT"
    overApproximatedOps: list[str] = Field(default_factory=list)


def _to_specs(items: list[SolverRuleAstInput] | None) -> list[RuleAstSpec] | None:
    if items is None:
        return None
    return [
        RuleAstSpec(
            rule_id=r.rule_id,
            version_num=r.version_num,
            jurisdiction=r.jurisdiction,
            applicability_ast=r.applicability_ast,
            rule_ast=r.rule_ast,
        )
        for r in items
    ]


@app.post(
    "/v1/internal/solver/verify",
    response_model=SolverVerifyResponse,
    dependencies=[Depends(require_internal_token)],
)
async def verify_solver_rules(
    req: SolverVerifyRequest,
    settings: Settings = Depends(get_settings),
) -> SolverVerifyResponse | JSONResponse:
    effective_settings = settings if isinstance(settings, Settings) else get_settings()
    try:
        res = await asyncio.wait_for(
            asyncio.to_thread(
                verify_rules_consistency,
                rules=_to_specs(req.rules) or [],
                baseline_rules=_to_specs(req.baseline_rules),
                assume_applicable=req.assume_applicable,
            ),
            timeout=effective_settings.solver_timeout_seconds,
        )
    except TimeoutError:
        return JSONResponse(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            content={
                "error_code": "SOLVER_TIMEOUT",
                "detail": f"Z3 verification exceeded timeout of {effective_settings.solver_timeout_seconds}s",
            },
        )
    return SolverVerifyResponse(
        status=res.status,
        satisfiable=res.satisfiable,
        conflictingRuleIds=res.conflicting_rule_ids,
        witnessModel=res.witness_model,
        regressionWitness=res.regression_witness,
        detail=res.detail,
        solverCoverage=res.solver_coverage,
        overApproximatedOps=res.over_approximated_ops,
    )


@app.post(
    "/v1/internal/solver/remediate",
    response_model=SolverRemediateResponse,
    dependencies=[Depends(require_internal_token)],
)
async def remediate_solver_facts(
    req: SolverRemediateRequest,
    settings: Settings = Depends(get_settings),
) -> SolverRemediateResponse | JSONResponse:
    effective_settings = settings if isinstance(settings, Settings) else get_settings()
    try:
        res = await asyncio.wait_for(
            asyncio.to_thread(
                compute_maxsmt_remediation,
                rules=_to_specs(req.rules) or [],
                current_facts=req.current_facts,
                immutable_fields=req.immutable_fields,
            ),
            timeout=effective_settings.solver_timeout_seconds,
        )
    except TimeoutError:
        return JSONResponse(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            content={
                "error_code": "SOLVER_TIMEOUT",
                "detail": f"Z3 remediation exceeded timeout of {effective_settings.solver_timeout_seconds}s",
            },
        )
    return SolverRemediateResponse(
        status=res.status,
        recommendedChanges=res.recommended_changes,
        remediatedFacts=res.remediated_facts,
        detail=res.detail,
        solverCoverage=res.solver_coverage,
        overApproximatedOps=res.over_approximated_ops,
    )


class AssistantChunkInput(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    chunk_id: str = Field(alias="chunkId")
    source_kind: str = Field(alias="sourceKind")
    tenant_id: str = Field(alias="tenantId")
    rule_id: str | None = Field(default=None, alias="ruleId")
    rule_status: str = Field(alias="ruleStatus")
    valid_from: str | None = Field(default=None, alias="validFrom")
    valid_to: str | None = Field(default=None, alias="validTo")
    section_title: str = Field(default="", alias="sectionTitle")
    content: str
    rrf_score: float = Field(default=0.0, alias="rrfScore")


class AssistantChatTurn(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class AssistantSynthesizeRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    question: str = Field(min_length=1)
    as_of_date: str | None = Field(default=None, alias="asOfDate")
    use_llm: bool = Field(default=False, alias="useLlm")
    chunks: list[AssistantChunkInput] = Field(default_factory=list)
    history: list[AssistantChatTurn] = Field(default_factory=list)
    known_rule_ids: list[str] | None = Field(default=None, alias="knownRuleIds", max_length=500)

    @field_validator("known_rule_ids")
    @classmethod
    def _sanitize_known_rule_ids(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return [
            item.strip()
            for item in value
            if isinstance(item, str) and 0 < len(item.strip()) <= 128
        ]


class AssistantCitationDto(BaseModel):
    chunkId: str
    ruleId: str | None
    sectionTitle: str
    ruleStatus: str
    validFrom: str | None
    excerpt: str


class AssistantSynthesizeResponse(BaseModel):
    answer: str
    grounded: bool
    refusalReason: str | None = None
    citations: list[AssistantCitationDto]
    citedChunkIds: list[str]
    modelUsed: str


@app.post(
    "/v1/internal/assistant/synthesize",
    response_model=AssistantSynthesizeResponse,
    dependencies=[Depends(require_internal_token)],
)
async def synthesize_assistant_answer(
    req: AssistantSynthesizeRequest,
    settings: Settings = Depends(get_settings),
    dispatch_ctx: DispatchContext = Depends(resolve_dispatch_context),
) -> AssistantSynthesizeResponse:
    chunk_inputs = [
        RetrievedChunkInput(
            chunk_id=c.chunk_id,
            source_kind=c.source_kind,
            tenant_id=c.tenant_id,
            rule_id=c.rule_id,
            rule_status=c.rule_status,
            valid_from=c.valid_from,
            valid_to=c.valid_to,
            section_title=c.section_title,
            content=c.content,
            rrf_score=c.rrf_score,
        )
        for c in req.chunks
    ]

    history_dicts = [{"role": t.role, "content": t.content} for t in req.history]
    if req.use_llm or dispatch_ctx.mode == "BYOK_API":
        async with acquire_inference_semaphore(dispatch_ctx):
            res = await asyncio.to_thread(
                synthesize_grounded_answer,
                req.question,
                req.as_of_date,
                chunk_inputs,
                settings,
                True,
                dispatch_ctx,
                history_dicts,
                req.known_rule_ids,
            )
    else:
        res = synthesize_grounded_answer(
            question=req.question,
            as_of_date=req.as_of_date,
            chunks=chunk_inputs,
            settings=settings,
            use_llm=False,
            history=history_dicts,
            known_rule_ids=req.known_rule_ids,
        )

    return AssistantSynthesizeResponse(
        answer=res.answer,
        grounded=res.grounded,
        refusalReason=res.refusal_reason,
        citations=[
            AssistantCitationDto(
                chunkId=cit.chunk_id,
                ruleId=cit.rule_id,
                sectionTitle=cit.section_title,
                ruleStatus=cit.rule_status,
                validFrom=cit.valid_from,
                excerpt=cit.excerpt,
            )
            for cit in res.citations
        ],
        citedChunkIds=res.cited_chunk_ids,
        modelUsed=res.model_used,
    )


@app.post(
    "/v1/internal/agent/step",
    response_model=AgentStepResponse,
    dependencies=[Depends(require_internal_token)],
)
async def internal_agent_step(
    req: AgentStepRequest,
    settings: Settings = Depends(get_settings),
    dispatch_ctx: DispatchContext = Depends(resolve_dispatch_context),
) -> AgentStepResponse:
    async with acquire_inference_semaphore(dispatch_ctx):
        return await asyncio.to_thread(
            plan_agent_step,
            req,
            settings=settings,
            dispatch_ctx=dispatch_ctx,
        )


class TestConnectionRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    provider_dialect: ProviderDialect = Field(alias="providerDialect")
    base_url: str | None = Field(default=None, alias="baseUrl")
    model_id: str | None = Field(default=None, alias="modelId")
    api_key: SecretStr | None = Field(default=None, alias="apiKey", repr=False)
    run_fallback_chat: bool = Field(default=False, alias="runFallbackChat")


class TestConnectionResponse(BaseModel):
    ok: bool
    status: str
    message: str
    availableModels: list[str]


@app.post(
    "/v1/internal/llm/test-connection",
    response_model=TestConnectionResponse,
    dependencies=[Depends(require_internal_token)],
)
async def internal_test_connection(
    req: TestConnectionRequest,
    settings: Settings = Depends(get_settings),
    dispatch_ctx: DispatchContext = Depends(resolve_dispatch_context),
) -> TestConnectionResponse:
    assert_byok_permitted(settings)
    ctx = DispatchContext(
        mode="BYOK_API",
        provider_dialect=req.provider_dialect,
        base_url=req.base_url or dispatch_ctx.base_url,
        model_id=req.model_id or dispatch_ctx.model_id,
        api_key=req.api_key or dispatch_ctx.api_key,
    )
    res = await asyncio.to_thread(
        test_byok_connection,
        ctx,
        settings=settings,
        run_fallback_chat=req.run_fallback_chat,
    )
    return TestConnectionResponse(
        ok=res.ok,
        status=res.status,
        message=res.message,
        availableModels=res.available_models,
    )


class DemoParseRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    plain_rule_text: str = Field(min_length=3, max_length=2000, alias="plainRuleText")
    plain_scenario_text: str | None = Field(default=None, max_length=4000, alias="plainScenarioText")


class DemoParseResponse(BaseModel):
    supported: bool
    unsupportedReason: str | None = None
    reasoningSummary: str
    ruleAst: dict[str, Any] | None = None
    facts: dict[str, Any]
    modelUsed: str


@app.post(
    "/v1/internal/demo/parse",
    response_model=DemoParseResponse,
    dependencies=[Depends(require_internal_token)],
)
async def internal_demo_parse(
    req: DemoParseRequest,
    settings: Settings = Depends(get_settings),
    dispatch_ctx: DispatchContext = Depends(resolve_dispatch_context),
) -> DemoParseResponse:
    async with acquire_inference_semaphore(dispatch_ctx):
        parsed = await asyncio.to_thread(
            parse_plain_english_demo,
            plain_rule_text=req.plain_rule_text,
            plain_scenario_text=req.plain_scenario_text,
            settings=settings,
            dispatch_context=dispatch_ctx,
            unload_after=True,
        )
    return DemoParseResponse(
        supported=parsed.supported,
        unsupportedReason=parsed.unsupported_reason,
        reasoningSummary=parsed.reasoning_summary,
        ruleAst=parsed.rule_ast,
        facts=parsed.facts,
        modelUsed=parsed.model_used,
    )


class DocumentExtractUploadResponse(BaseModel):
    documentId: str | None = None
    filename: str
    sourceType: Literal["pdf", "text"]
    sha256: str
    byteSize: int
    pageCount: int
    charCount: int
    truncated: bool
    extractionBackend: str
    ipiFlags: list[str]
    markdownText: str
    schemaFieldsUsed: list[str] | None = None


def _has_control_chars(value: str) -> bool:
    return any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in value)


def _strip_control_chars(value: str) -> str:
    return "".join(ch for ch in value if 0x20 <= ord(ch) != 0x7F)


def _sanitize_upload_filename(raw_name: str) -> str:
    cleaned = _strip_control_chars(raw_name)
    base = PurePosixPath(PureWindowsPath(cleaned).name).name
    return _strip_control_chars(base).strip()


def _validate_multipart_content_type(content_type: str) -> None:
    if "\r" in content_type or "\n" in content_type:
        raise ValueError("Content-Type header must not contain CR or LF characters")
    if not content_type.lower().startswith("multipart/form-data"):
        raise ValueError("Content-Type must be multipart/form-data with a boundary parameter")
    boundaries: list[str] = []
    for segment in content_type.split(";")[1:]:
        part = segment.strip()
        if not part or "=" not in part:
            continue
        key, raw_val = part.split("=", 1)
        if key.strip().lower() == "boundary":
            val = raw_val.strip()
            if len(val) >= 2 and val[0] == '"' and val[-1] == '"':
                val = val[1:-1]
            boundaries.append(val)
    if len(boundaries) != 1:
        raise ValueError("Content-Type must include exactly one boundary parameter")
    boundary = boundaries[0]
    if not boundary or len(boundary) > _MAX_BOUNDARY_LENGTH or _has_control_chars(boundary):
        raise ValueError("Invalid multipart boundary parameter")


def _parse_multipart_upload_with_schema(
    content_type: str,
    raw_body: bytes,
) -> tuple[str | None, bytes | None, str | None, str | None, str | None]:
    """Parse multipart/form-data using stdlib email.parser (no python-multipart dependency required)."""
    _validate_multipart_content_type(content_type)
    mime_blob = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("latin-1") + raw_body
    msg = BytesParser(policy=email_default_policy).parsebytes(mime_blob)
    del mime_blob
    if not msg.is_multipart():
        raise ValueError("Malformed multipart/form-data payload")

    filename: str | None = None
    file_bytes: bytes | None = None
    document_id: str | None = None
    max_chars_raw: str | None = None
    fact_schema_raw: str | None = None
    seen_file_part = False
    seen_document_id_part = False
    seen_max_chars_part = False
    seen_schema_part = False

    for part in msg.iter_parts():
        cte = (part.get("Content-Transfer-Encoding") or "").strip().lower()
        if cte not in _ALLOWED_TRANSFER_ENCODINGS:
            raise ValueError("Unsupported Content-Transfer-Encoding in multipart part")
        name = part.get_param("name", header="content-disposition")
        payload = part.get_payload(decode=True)
        if payload is None:
            continue
        if name == "file":
            if seen_file_part:
                raise ValueError("Duplicate multipart field 'file' is not allowed")
            seen_file_part = True
            raw_fname = part.get_filename() or ""
            filename = _sanitize_upload_filename(raw_fname)
            file_bytes = payload
        elif name == "document_id":
            if seen_document_id_part:
                raise ValueError("Duplicate multipart field 'document_id' is not allowed")
            seen_document_id_part = True
            document_id = payload.decode("utf-8", errors="replace").strip() or None
        elif name == "max_chars":
            if seen_max_chars_part:
                raise ValueError("Duplicate multipart field 'max_chars' is not allowed")
            seen_max_chars_part = True
            max_chars_raw = payload.decode("utf-8", errors="replace").strip() or None
        elif name == "fact_schema":
            if seen_schema_part:
                raise ValueError("Duplicate multipart field 'fact_schema' is not allowed")
            seen_schema_part = True
            if len(payload) > MAX_SCHEMA_JSON_BYTES:
                raise InvalidFactSchemaError(
                    f"fact_schema exceeds maximum allowed size of {MAX_SCHEMA_JSON_BYTES} bytes"
                )
            try:
                decoded = payload.decode("utf-8").strip()
            except UnicodeDecodeError as exc:
                raise InvalidFactSchemaError("fact_schema must be valid UTF-8 JSON") from exc
            fact_schema_raw = decoded or None

    return filename, file_bytes, document_id, max_chars_raw, fact_schema_raw


def _reject_duplicate_json_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    obj: dict[str, Any] = {}
    for key, value in pairs:
        if key in obj:
            raise InvalidFactSchemaError("Duplicate JSON key in fact_schema is not allowed")
        obj[key] = value
    return obj


def _parse_multipart_upload(
    content_type: str,
    raw_body: bytes,
) -> tuple[str | None, bytes | None, str | None, str | None]:
    """Parse multipart/form-data returning the legacy 4-tuple for backward compatibility."""
    filename, file_bytes, document_id, max_chars_raw, _ = _parse_multipart_upload_with_schema(
        content_type, raw_body
    )
    return filename, file_bytes, document_id, max_chars_raw


@app.post(
    "/internal/v1/documents/extract-upload",
    response_model=DocumentExtractUploadResponse,
    dependencies=[Depends(require_internal_token)],
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["file"],
                        "properties": {
                            "file": {"type": "string", "format": "binary"},
                            "document_id": {"type": "string"},
                            "max_chars": {"type": "integer", "minimum": 1},
                            "fact_schema": {
                                "type": "string",
                                "description": "Optional JSON-encoded Draft 2020-12 fact schema (max 64 KiB)",
                            },
                        },
                    }
                }
            },
        }
    },
)
async def extract_uploaded_document(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> DocumentExtractUploadResponse | JSONResponse:
    max_bytes = settings.max_upload_bytes
    max_envelope_bytes = max_bytes + _MULTIPART_OVERHEAD_BYTES

    content_length_hdr = request.headers.get("content-length")
    if content_length_hdr:
        try:
            if int(content_length_hdr) > max_envelope_bytes:
                return JSONResponse(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    content={
                        "error_code": "UPLOAD_TOO_LARGE",
                        "detail": f"Upload exceeds maximum allowed size of {max_bytes} bytes",
                    },
                )
        except ValueError:
            pass

    content_type = request.headers.get("content-type", "")
    if "\r" in content_type or "\n" in content_type or not content_type.lower().startswith("multipart/form-data"):
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={
                "error_code": "INVALID_MULTIPART",
                "detail": "Content-Type must be multipart/form-data",
            },
        )

    async with UPLOAD_PARSE_SEMAPHORE:
        buf = bytearray()
        async for chunk in request.stream():
            if not chunk:
                continue
            if len(buf) + len(chunk) > max_envelope_bytes:
                buf.clear()
                del buf
                return JSONResponse(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    content={
                        "error_code": "UPLOAD_TOO_LARGE",
                        "detail": f"Upload exceeds maximum allowed size of {max_bytes} bytes",
                    },
                )
            buf.extend(chunk)

        raw_body = bytes(buf)
        buf.clear()
        del buf
        try:
            (
                filename,
                file_bytes,
                document_id,
                max_chars_raw,
                fact_schema_raw,
            ) = _parse_multipart_upload_with_schema(content_type, raw_body)
        except InvalidFactSchemaError as exc:
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"error_code": "INVALID_FACT_SCHEMA", "detail": str(exc)},
            )
        except (ValueError, UnicodeEncodeError):
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"error_code": "INVALID_MULTIPART", "detail": "Malformed multipart/form-data payload"},
            )
        finally:
            del raw_body

    schema_fields_used: list[str] | None = None
    if fact_schema_raw is not None:
        try:
            parsed_schema = json.loads(fact_schema_raw, object_pairs_hook=_reject_duplicate_json_keys)
            specs = parse_and_validate_fact_schema(parsed_schema)
            schema_fields_used = [spec.name for spec in specs]
        except InvalidFactSchemaError as exc:
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"error_code": "INVALID_FACT_SCHEMA", "detail": str(exc)},
            )
        except (ValueError, RecursionError):
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"error_code": "INVALID_FACT_SCHEMA", "detail": "Invalid JSON in fact_schema"},
            )

    if not filename or file_bytes is None:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"error_code": "MISSING_FILE", "detail": "Multipart field 'file' with filename is required"},
        )

    if len(file_bytes) == 0:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"error_code": "EMPTY_UPLOAD", "detail": "Uploaded file is empty"},
        )

    if len(file_bytes) > max_bytes:
        return JSONResponse(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            content={
                "error_code": "UPLOAD_TOO_LARGE",
                "detail": f"Uploaded file exceeds maximum allowed size of {max_bytes} bytes",
            },
        )

    if document_id is not None and len(document_id) > 256:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"error_code": "INVALID_DOCUMENT_ID", "detail": "document_id must be <= 256 characters"},
        )

    max_chars: int | None = None
    if max_chars_raw is not None:
        try:
            max_chars = int(max_chars_raw)
        except ValueError:
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"error_code": "INVALID_MAX_CHARS", "detail": "max_chars must be a positive integer"},
            )
        if max_chars < 1:
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"error_code": "INVALID_MAX_CHARS", "detail": "max_chars must be a positive integer"},
            )

    ext = Path(filename).suffix.lower()
    source_type = _ALLOWED_UPLOAD_EXTENSIONS.get(ext)
    if source_type is None:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={
                "error_code": "UNSUPPORTED_FILE_TYPE",
                "detail": "Only .pdf and .txt uploads are supported",
            },
        )

    if source_type == "pdf" and not file_bytes.startswith(_PDF_MAGIC_PREFIX):
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={
                "error_code": "INVALID_PDF_MAGIC",
                "detail": "Uploaded .pdf file does not begin with %PDF- magic bytes",
            },
        )

    if source_type == "text":
        try:
            file_bytes.decode("utf-8")
        except UnicodeDecodeError:
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={
                    "error_code": "INVALID_TEXT_ENCODING",
                    "detail": "Uploaded .txt file must be valid UTF-8",
                },
            )

    sha256_hex = hashlib.sha256(file_bytes).hexdigest()
    allowed_root = Path(settings.allowed_ingest_dir).expanduser().resolve(strict=False)
    allowed_root.mkdir(parents=True, exist_ok=True)

    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            dir=allowed_root,
            prefix="upload_",
            suffix=ext,
            delete=False,
        ) as tmp_file:
            tmp_file.write(file_bytes)
            tmp_file.flush()
            tmp_path = Path(tmp_file.name)

        if source_type == "pdf":
            async with LOCAL_INFERENCE_SEMAPHORE:
                extracted = await asyncio.to_thread(
                    extract_document,
                    source_type=source_type,
                    file_path=str(tmp_path),
                    artifacts_path=settings.docling_artifacts_path,
                    allowed_ingest_dir=str(allowed_root),
                )
        else:
            extracted = await asyncio.to_thread(
                extract_document,
                source_type=source_type,
                file_path=str(tmp_path),
                artifacts_path=settings.docling_artifacts_path,
                allowed_ingest_dir=str(allowed_root),
            )
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)

    markdown_text = extracted.markdown_text
    truncated = False
    if max_chars is not None and len(markdown_text) > max_chars:
        markdown_text = markdown_text[:max_chars]
        truncated = True

    return DocumentExtractUploadResponse(
        documentId=document_id,
        filename=filename,
        sourceType=source_type,  # type: ignore[arg-type]
        sha256=sha256_hex,
        byteSize=len(file_bytes),
        pageCount=extracted.page_count,
        charCount=len(markdown_text),
        truncated=truncated,
        extractionBackend=extracted.extraction_backend,
        ipiFlags=extracted.ipi_flags,
        markdownText=markdown_text,
        schemaFieldsUsed=schema_fields_used,
    )
