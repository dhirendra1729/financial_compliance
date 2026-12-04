from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from difflib import SequenceMatcher
from typing import Any

from app.compiler.ast_eval import (
    check_citation_grounded,
    evaluate_ast_python,
    evaluate_deogen_fixture,
)
from app.compiler.irac_compiler import CompiledClauseArtifact, canonical_ast_sha256, round_trip_ast


@dataclass(frozen=True)
class CompileScorecard:
    total_clauses: int
    schema_valid_rate: float
    boundary_fixture_pass_rate: float
    ast_round_trip_rate: float
    citation_groundedness_rate: float
    human_edit_distance_ratio: float

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def compute_edit_distance_ratio(compiled_ast: dict[str, Any], human_approved_ast: dict[str, Any]) -> float:
    """Normalized structural edit distance in [0.0, 1.0] between LLM AST and approved AST."""
    a = json.dumps(compiled_ast, sort_keys=True)
    b = json.dumps(human_approved_ast, sort_keys=True)
    if a == b:
        return 0.0
    similarity = SequenceMatcher(None, a, b).ratio()
    return round(1.0 - similarity, 4)


def score_compiled_clauses(artifacts: list[CompiledClauseArtifact]) -> CompileScorecard:
    n = len(artifacts)
    if n == 0:
        return CompileScorecard(0, 0.0, 0.0, 0.0, 0.0, 0.0)

    schema_valid_count = sum(1 for a in artifacts if a.schema_valid)

    round_trip_count = 0
    for a in artifacts:
        if not a.schema_valid:
            continue
        ok1, d1 = round_trip_ast(a.applicability_ast)
        ok2, d2 = round_trip_ast(a.rule_ast)
        if ok1 and ok2 and canonical_ast_sha256(d2) == a.ast_sha256:
            round_trip_count += 1

    grounded_count = sum(
        1 for a in artifacts if check_citation_grounded(a.grounded_quote, a.source_text)
    )

    total_fixtures = 0
    passed_fixtures = 0
    for a in artifacts:
        for fix in a.deo_gen_fixtures:
            total_fixtures += 1
            matched, _ = evaluate_deogen_fixture(a.applicability_ast, a.rule_ast, fix)
            if matched:
                passed_fixtures += 1

    boundary_rate = (passed_fixtures / total_fixtures) if total_fixtures > 0 else 0.0
    return CompileScorecard(
        total_clauses=n,
        schema_valid_rate=round(schema_valid_count / n, 4),
        boundary_fixture_pass_rate=round(boundary_rate, 4),
        ast_round_trip_rate=round(round_trip_count / n, 4),
        citation_groundedness_rate=round(grounded_count / n, 4),
        human_edit_distance_ratio=0.0,
    )


__all__ = [
    "CompileScorecard",
    "check_citation_grounded",
    "compute_edit_distance_ratio",
    "evaluate_ast_python",
    "evaluate_deogen_fixture",
    "score_compiled_clauses",
]
