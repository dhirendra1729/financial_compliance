"""Z3 formal consistency & DPDP-vs-PMLA statutory precedence tests for India commercial packs."""

from __future__ import annotations

import json
from pathlib import Path

from app.solver.z3_verifier import RuleAstSpec, verify_rules_consistency

CATALOG_DIR = Path(__file__).resolve().parents[3] / "rule-packs" / "catalog"


def _load_specs(prefix: str) -> list[RuleAstSpec]:
    manifest = json.loads((CATALOG_DIR / f"{prefix}.manifest.json").read_text(encoding="utf-8"))
    return [
        RuleAstSpec(
            rule_id=r["rule_id"],
            version_num=1,
            jurisdiction=r.get("jurisdiction"),
            applicability_ast=r.get("applicability_ast"),
            rule_ast=r.get("rule_ast"),
        )
        for r in manifest["rules"]
    ]


def test_naive_dpdp_vs_pmla_retention_detects_unsat_conflict() -> None:
    naive_dpdp_erasure = RuleAstSpec(
        rule_id="NAIVE-DPDP-ERASE",
        jurisdiction="IN",
        applicability_ast={"op": "IN_SET", "nodeId": "a1", "fieldPath": "country_code", "allowedValues": ["IN"], "negate": False},
        rule_ast={"op": "DECIMAL_CMP", "nodeId": "r1", "leftFieldPath": "retention_years_configured", "operator": "EQ", "rightLiteral": 0},
    )
    pmla_retention = RuleAstSpec(
        rule_id="IN-PMLA-RETENTION-5YR",
        jurisdiction="IN",
        applicability_ast={"op": "IN_SET", "nodeId": "a2", "fieldPath": "country_code", "allowedValues": ["IN"], "negate": False},
        rule_ast={"op": "DECIMAL_CMP", "nodeId": "r2", "leftFieldPath": "retention_years_configured", "operator": "GTE", "rightLiteral": 5},
    )
    result = verify_rules_consistency([naive_dpdp_erasure, pmla_retention], assume_applicable=True)
    assert result.status == "UNSAT_CONFLICT"
    assert result.satisfiable is False
    assert set(result.conflicting_rule_ids) == {"NAIVE-DPDP-ERASE", "IN-PMLA-RETENTION-5YR"}


def test_all_four_india_packs_are_z3_consistent_with_precedence_guards() -> None:
    for prefix in [
        "in_rbi_dl_kfs_2025",
        "in_state_mla_shops",
        "in_rbi_papg_colend",
        "in_meity_dpdp_2025",
    ]:
        specs = _load_specs(prefix)
        result = verify_rules_consistency(specs, assume_applicable=False)
        assert result.status == "SAT", f"Expected SAT for {prefix}, got {result.status}: {result.detail}"
        assert result.satisfiable is True
