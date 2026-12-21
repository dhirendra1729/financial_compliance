from __future__ import annotations

import hashlib
import json
import re
from typing import Annotated, Any, Literal, Union

import httpx
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError

from app.compiler.ast_eval import check_citation_grounded, evaluate_deogen_fixture
from app.compiler.clause_segmenter import SegmentedClause
from app.config import Settings
from app.gateway.dispatcher import DispatchContext, LlmGatewayError, invoke_structured_chat

VerdictType = Literal[
    "PASS",
    "FAIL",
    "EXEMPTED",
    "INDETERMINATE",
    "NOT_APPLICABLE_EXEMPT",
    "NOT_APPLICABLE_OUT_OF_SCOPE",
]


class AllOfNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["ALL_OF"] = "ALL_OF"
    nodeId: str
    children: list[RuleNodeModel]


class AnyOfNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["ANY_OF"] = "ANY_OF"
    nodeId: str
    children: list[RuleNodeModel]


class NotNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["NOT"] = "NOT"
    nodeId: str
    child: RuleNodeModel


class ExceptionGuardNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["EXCEPTION_GUARD"] = "EXCEPTION_GUARD"
    nodeId: str
    applicableCondition: RuleNodeModel | None = None
    complianceCondition: RuleNodeModel
    unlessException: RuleNodeModel | None = None
    effectOnException: VerdictType | None = "NOT_APPLICABLE_EXEMPT"


class PresenceCheckNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["PRESENT"] = "PRESENT"
    nodeId: str
    fieldPath: str


class DecimalCompareNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["DECIMAL_CMP"] = "DECIMAL_CMP"
    nodeId: str
    leftFieldPath: str
    operator: Literal["EQ", "NEQ", "GT", "GTE", "LT", "LTE"]
    rightLiteral: float | int | str | None = None
    rightFieldPath: str | None = None
    tolerance: float | int | str | None = None


class StringInSetNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["IN_SET"] = "IN_SET"
    nodeId: str
    fieldPath: str
    allowedValues: list[str]
    negate: bool = False


class DateWithinDaysNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["DATE_WITHIN_DAYS"] = "DATE_WITHIN_DAYS"
    nodeId: str
    laterFieldPath: str
    earlierFieldPath: str
    minDays: int = 0
    maxDays: int


class AprIrrCheckNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["APR_IRR_CHECK"] = "APR_IRR_CHECK"
    nodeId: str
    sanctionedAmountField: str
    feesToReField: str
    feesThirdPartyViaReField: str
    epiAmountField: str
    tenureMonthsField: str
    statedAprField: str
    tolerancePercent: float = 0.10


class SetDiffEmptyNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["SET_DIFF_EMPTY"] = "SET_DIFF_EMPTY"
    nodeId: str
    sourceSetField: str
    baselineSetField: str
    explicitConsentField: str


class CelLeafNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op: Literal["CEL_LEAF"] = "CEL_LEAF"
    nodeId: str
    expression: str


RuleNodeModel = Annotated[
    Union[
        AllOfNode,
        AnyOfNode,
        NotNode,
        ExceptionGuardNode,
        PresenceCheckNode,
        DecimalCompareNode,
        StringInSetNode,
        DateWithinDaysNode,
        AprIrrCheckNode,
        SetDiffEmptyNode,
        CelLeafNode,
    ],
    Field(discriminator="op"),
]

AllOfNode.model_rebuild()
AnyOfNode.model_rebuild()
NotNode.model_rebuild()
ExceptionGuardNode.model_rebuild()

RULE_NODE_ADAPTER: TypeAdapter[RuleNodeModel] = TypeAdapter(RuleNodeModel)


class IracDecomposition(BaseModel):
    issue: str
    rule_summary: str
    actor_scope: list[str] = Field(default_factory=list)
    exempted_actors: list[str] = Field(default_factory=list)
    jurisdictions: list[str] = Field(default_factory=list)
    conditions: list[str] = Field(default_factory=list)
    exceptions: list[str] = Field(default_factory=list)
    citation_quotes: list[str] = Field(default_factory=list)


class DeoGenFixture(BaseModel):
    scenario: Literal["PASS", "FAIL", "INDETERMINATE", "EXEMPTED"]
    company_type: str = "STATE_LENDER"
    target_state: str = "MH"
    facts: dict[str, Any] = Field(default_factory=dict)
    expected_applicable: bool = True
    expected_verdict: VerdictType


class CitationEdge(BaseModel):
    edge_type: Literal[
        "PART_OF", "REFERENCES", "DELEGATES_TO", "SPECIFIES", "DEFINES", "REQUIRES_FORM"
    ] = "REFERENCES"
    target_ref: str


class CompiledClauseBundle(BaseModel):
    applicability_ast: RuleNodeModel
    rule_ast: RuleNodeModel
    deo_gen_fixtures: list[DeoGenFixture] = Field(min_length=2, max_length=6)
    citation_edges: list[CitationEdge] = Field(default_factory=list)
    grounded_quote: str


class CompiledClauseArtifact(BaseModel):
    clause_id: str
    citation_ref: str
    source_text: str
    irac: IracDecomposition
    applicability_ast: dict[str, Any]
    rule_ast: dict[str, Any]
    ast_sha256: str
    deo_gen_fixtures: list[dict[str, Any]]
    citation_edges: list[dict[str, str]]
    grounded_quote: str
    schema_valid: bool
    round_trip_ok: bool
    repair_attempts: int
    repair_error: str | None = None


_IRAC_SYSTEM_PROMPT = """Respond ONLY with a single JSON object matching these exact keys:
{
  "issue": "short legal question",
  "rule_summary": "concise rule requirement",
  "actor_scope": ["RBI_NBFC" | "STATE_LENDER" | "COMMERCIAL_ESTABLISHMENT"],
  "exempted_actors": ["..."],
  "jurisdictions": ["IN_FEDERAL" | "MH" | "KA"],
  "conditions": ["condition1"],
  "exceptions": ["exception1"],
  "citation_quotes": ["exact verbatim substring from source text"]
}"""

_AST_SYSTEM_PROMPT = """Compile the legal clause into a single JSON object (NO markdown, NO extra keys on AST nodes).
Allowed `op` schemas (use ONLY these exact camelCase keys):
- ALL_OF: {"op":"ALL_OF","nodeId":"id","children":[<node>,...]}
- ANY_OF: {"op":"ANY_OF","nodeId":"id","children":[<node>,...]}
- NOT: {"op":"NOT","nodeId":"id","child":<node>}
- EXCEPTION_GUARD: {"op":"EXCEPTION_GUARD","nodeId":"id","applicableCondition":<node>|null,"complianceCondition":<node>,"unlessException":<node>|null,"effectOnException":"NOT_APPLICABLE_EXEMPT"}
- PRESENT: {"op":"PRESENT","nodeId":"id","fieldPath":"snake_case_field"}
- DECIMAL_CMP: {"op":"DECIMAL_CMP","nodeId":"id","leftFieldPath":"snake_case_field","operator":"EQ|NEQ|GT|GTE|LT|LTE","rightLiteral":number}
- IN_SET: {"op":"IN_SET","nodeId":"id","fieldPath":"company_type|target_state|field","allowedValues":["VAL"],"negate":false}
- DATE_WITHIN_DAYS: {"op":"DATE_WITHIN_DAYS","nodeId":"id","laterFieldPath":"d2","earlierFieldPath":"d1","minDays":0,"maxDays":60}
- APR_IRR_CHECK: {"op":"APR_IRR_CHECK","nodeId":"id","sanctionedAmountField":"sanctioned_amount","feesToReField":"fees_to_re","feesThirdPartyViaReField":"fees_third_party_via_re","epiAmountField":"epi_amount","tenureMonthsField":"tenure_months","statedAprField":"stated_apr_pct","tolerancePercent":0.10}
- SET_DIFF_EMPTY: {"op":"SET_DIFF_EMPTY","nodeId":"id","sourceSetField":"sanction_fees_set","baselineSetField":"kfs_fees_set","explicitConsentField":"explicit_borrower_consent"}

NOTE: Use fieldPath "target_state" for jurisdiction filtering, "company_type" for actor filtering, and flat snake_case keys inside `facts` in `deo_gen_fixtures`.
For APR_IRR_CHECK fixtures, use RBI Annex B values {"sanctioned_amount":20000,"fees_to_re":400,"fees_third_party_via_re":0,"epi_amount":970,"tenure_months":24,"stated_apr_pct":17.10} for PASS and "stated_apr_pct":25.0 for FAIL.
`deo_gen_fixtures` MUST have 3 fixtures:
1. scenario "PASS" -> expected_applicable: true, expected_verdict: "PASS"
2. scenario "INDETERMINATE" -> facts: {}, expected_applicable: true, expected_verdict: "INDETERMINATE"
3. scenario "FAIL" (with failing fact) -> expected_applicable: true, expected_verdict: "FAIL", OR "EXEMPTED" (if exempted actor) -> expected_applicable: false, expected_verdict: "NOT_APPLICABLE_EXEMPT".
`grounded_quote` MUST be an exact verbatim substring (>=15 chars) from Original Clause Text.

Output JSON shape:
{
  "applicability_ast": <node>,
  "rule_ast": <node>,
  "deo_gen_fixtures": [
    {"scenario":"PASS","company_type":"...","target_state":"...","facts":{...},"expected_applicable":true,"expected_verdict":"PASS"}
  ],
  "citation_edges": [{"edge_type":"PART_OF","target_ref":"..."}],
  "grounded_quote": "..."
}"""


def canonical_ast_sha256(ast_dict: dict[str, Any]) -> str:
    canonical = json.dumps(ast_dict, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def round_trip_ast(raw_ast: dict[str, Any]) -> tuple[bool, dict[str, Any]]:
    """Validate -> serialize -> re-parse -> confirm lossless round-trip parity."""
    parsed = RULE_NODE_ADAPTER.validate_python(raw_ast)
    dumped_once = parsed.model_dump(mode="json")
    reparsed = RULE_NODE_ADAPTER.validate_json(json.dumps(dumped_once))
    dumped_twice = reparsed.model_dump(mode="json")
    return dumped_once == dumped_twice, dumped_twice


def unload_ollama_model(settings: Settings) -> None:
    """Explicitly evicts the Ollama model from VRAM/RAM using keep_alive=0."""
    try:
        httpx.post(
            f"{settings.ollama_base_url.rstrip('/')}/api/generate",
            json={"model": settings.ollama_model, "prompt": "", "keep_alive": 0},
            timeout=10.0,
        )
    except Exception:
        pass


def _ollama_chat_json(
    settings: Settings,
    *,
    messages: list[dict[str, str]],
    keep_alive: str | int,
) -> str:
    payload = {
        "model": settings.ollama_model,
        "messages": messages,
        "format": "json",
        "stream": False,
        "keep_alive": keep_alive,
        "options": {
            "temperature": 0.0,
            "num_ctx": 8192,
            "num_predict": 1400,
        },
    }
    resp = httpx.post(
        f"{settings.ollama_base_url.rstrip('/')}/api/chat",
        json=payload,
        timeout=settings.request_timeout_seconds,
    )
    resp.raise_for_status()
    return resp.json()["message"]["content"]


def compile_clause_with_repair(
    clause: SegmentedClause,
    *,
    jurisdiction: str,
    title: str,
    settings: Settings,
    instructor_client: Any | None = None,
    max_repair_attempts: int = 10,
    unload_after: bool = True,
    enforce_deogen_parity: bool = True,
    dispatch_context: DispatchContext | None = None,
) -> CompiledClauseArtifact:
    """3-stage IRAC -> RuleNode AST -> DeoGen compiler with bounded N<=10 repair loop."""
    use_byok = dispatch_context is not None and dispatch_context.mode == "BYOK_API"

    def _run_json_prompt(msgs: list[dict[str, str]], keep_alive: str | int) -> str:
        if use_byok and dispatch_context is not None:
            sys_msg = "\n\n".join(m["content"] for m in msgs if m["role"] == "system")
            usr_msg = "\n\n".join(m["content"] for m in msgs if m["role"] != "system")
            raw, _ = invoke_structured_chat(
                context=dispatch_context,
                settings=settings,
                system_prompt=sys_msg,
                user_prompt=usr_msg,
                keep_alive=keep_alive,
                timeout_s=settings.request_timeout_seconds,
            )
            return raw
        return _ollama_chat_json(settings, keep_alive=keep_alive, messages=msgs)

    try:
        if instructor_client is not None:
            irac = instructor_client.chat.completions.create(
                model=settings.ollama_model,
                temperature=0.0,
                max_retries=2,
                extra_body={"keep_alive": settings.ollama_keep_alive},
                response_model=IracDecomposition,
                messages=[
                    {"role": "system", "content": _IRAC_SYSTEM_PROMPT},
                    {
                        "role": "user",
                        "content": (
                            f"Jurisdiction: {jurisdiction}\nTitle: {title}\n"
                            f"Citation: {clause.citation_ref}\n\nClause Text:\n{clause.source_text}"
                        ),
                    },
                ],
            )
        else:
            irac_raw = _run_json_prompt(
                [
                    {"role": "system", "content": _IRAC_SYSTEM_PROMPT},
                    {
                        "role": "user",
                        "content": (
                            f"Jurisdiction: {jurisdiction}\nTitle: {title}\n"
                            f"Citation: {clause.citation_ref}\n\nClause Text:\n{clause.source_text}"
                        ),
                    },
                ],
                "2m",
            )
            irac = IracDecomposition.model_validate_json(irac_raw)

        last_error: str | None = None
        best_schema_valid: CompiledClauseArtifact | None = None
        attempts = 0
        messages: list[dict[str, str]] = [
            {"role": "system", "content": _AST_SYSTEM_PROMPT},
            {
                "role": "user",
                "content": (
                    f"Jurisdiction: {jurisdiction}\nTitle: {title}\nCitation: {clause.citation_ref}\n\n"
                    f"IRAC Summary: {irac.rule_summary}\nActors: {irac.actor_scope} | "
                    f"Exempt: {irac.exempted_actors}\n\n"
                    f"Original Clause Text:\n{clause.source_text}"
                ),
            },
        ]

        for attempt in range(1, max_repair_attempts + 1):
            attempts = attempt
            try:
                if instructor_client is not None:
                    candidate = instructor_client.chat.completions.create(
                        model=settings.ollama_model,
                        temperature=0.0,
                        max_retries=1,
                        extra_body={"keep_alive": settings.ollama_keep_alive},
                        response_model=CompiledClauseBundle,
                        messages=messages,
                    )
                else:
                    raw_json = _run_json_prompt(messages, "2m")
                    candidate = CompiledClauseBundle.model_validate_json(raw_json)

                app_ok, app_dict = round_trip_ast(candidate.applicability_ast.model_dump(mode="json"))
                rule_ok, rule_dict = round_trip_ast(candidate.rule_ast.model_dump(mode="json"))
                if not (app_ok and rule_ok):
                    raise ValueError("AST round-trip parity check failed")

                artifact = CompiledClauseArtifact(
                    clause_id=clause.clause_id,
                    citation_ref=clause.citation_ref,
                    source_text=clause.source_text,
                    irac=irac,
                    applicability_ast=app_dict,
                    rule_ast=rule_dict,
                    ast_sha256=canonical_ast_sha256(rule_dict),
                    deo_gen_fixtures=[f.model_dump(mode="json") for f in candidate.deo_gen_fixtures],
                    citation_edges=[e.model_dump(mode="json") for e in candidate.citation_edges],
                    grounded_quote=candidate.grounded_quote,
                    schema_valid=True,
                    round_trip_ok=True,
                    repair_attempts=attempts,
                    repair_error=None,
                )
                best_schema_valid = artifact

                if enforce_deogen_parity:
                    mismatches: list[str] = []
                    if not check_citation_grounded(artifact.grounded_quote, clause.source_text):
                        mismatches.append("grounded_quote must be an exact substring (>=12 chars) from Original Clause Text")
                    for idx_f, fix in enumerate(artifact.deo_gen_fixtures, start=1):
                        matched, actual = evaluate_deogen_fixture(app_dict, rule_dict, fix)
                        if not matched:
                            mismatches.append(
                                f"Fixture #{idx_f} ({fix.get('scenario')}, company_type={fix.get('company_type')}, "
                                f"target_state={fix.get('target_state')}): expected {fix.get('expected_verdict')}, "
                                f"AST evaluated to {actual}"
                            )
                    if mismatches:
                        raise ValueError("; ".join(mismatches))

                return artifact
            except LlmGatewayError:
                raise
            except (ValidationError, ValueError, Exception) as exc:
                last_error = _compact_error(str(exc))
                # Keep history bounded so context stays crisp on 7B models
                if len(messages) > 4:
                    messages = messages[:2]
                messages.append(
                    {
                        "role": "user",
                        "content": (
                            f"Validation / DeoGen execution mismatch on previous JSON: {last_error}\n"
                            "Fix the AST structure, fieldPaths, or DeoGen fixtures so every fixture evaluates to its "
                            "expected_verdict and grounded_quote is verbatim from the clause. "
                            "Return ONLY corrected valid JSON."
                        ),
                    }
                )

        if best_schema_valid is not None:
            return best_schema_valid.model_copy(
                update={"repair_attempts": attempts, "repair_error": last_error}
            )

        fallback_app = {
            "op": "PRESENT",
            "nodeId": f"{clause.clause_id}-app-fallback",
            "fieldPath": "company_type",
        }
        fallback_rule = {
            "op": "PRESENT",
            "nodeId": f"{clause.clause_id}-rule-fallback",
            "fieldPath": "compliance_evidence_present",
        }
        return CompiledClauseArtifact(
            clause_id=clause.clause_id,
            citation_ref=clause.citation_ref,
            source_text=clause.source_text,
            irac=irac,
            applicability_ast=fallback_app,
            rule_ast=fallback_rule,
            ast_sha256=canonical_ast_sha256(fallback_rule),
            deo_gen_fixtures=[],
            citation_edges=[],
            grounded_quote="",
            schema_valid=False,
            round_trip_ok=False,
            repair_attempts=attempts,
            repair_error=last_error,
        )
    finally:
        if (
            not use_byok
            and instructor_client is None
            and unload_after
            and str(settings.ollama_keep_alive) == "0"
        ):
            unload_ollama_model(settings)


def _compact_error(msg: str) -> str:
    cleaned = re.sub(r"\s+", " ", msg).strip()
    return cleaned[:450]
