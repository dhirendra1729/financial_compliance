from __future__ import annotations

import math
import re
from datetime import date
from decimal import Decimal, InvalidOperation
from difflib import SequenceMatcher
from typing import Any


def _lookup_fact(node_ctx: dict[str, Any], path: str) -> Any:
    if path in ("company_type", "target_state", "company_id", "operating_states", "as_of_date"):
        return node_ctx.get(path)
    facts = node_ctx.get("facts") or {}
    if path in facts:
        return facts[path]
    cur: Any = facts
    for part in path.split("."):
        if isinstance(cur, dict):
            cur = cur.get(part)
        else:
            return None
    return cur


def _to_decimal(val: Any) -> Decimal | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        cleaned = str(val).replace(",", "").replace("Rs.", "").replace("₹", "").strip()
        return Decimal(cleaned) if cleaned else None
    except (InvalidOperation, ValueError):
        return None


def _eval_apr_irr_percent(
    sanctioned: Decimal, fees_re: Decimal, fees_tp: Decimal, epi: Decimal, tenure: int
) -> Decimal:
    net = float(sanctioned - fees_re - fees_tp)
    pmt = float(epi)
    if net <= 0 or tenure <= 0 or pmt * tenure <= net:
        return Decimal("0.00")

    def pv(r: float) -> float:
        return pmt * (1.0 - math.pow(1.0 + r, -tenure)) / r

    lo, hi = 1e-7, 1.0
    for _ in range(100):
        mid = 0.5 * (lo + hi)
        if pv(mid) > net:
            lo = mid
        else:
            hi = mid
    monthly = 0.5 * (lo + hi)
    return Decimal(str(round(monthly * 12.0 * 100.0, 2)))


def evaluate_ast_python(node: dict[str, Any], ctx: dict[str, Any]) -> str:
    """Reference Python evaluator matching Java RuleEvaluator semantics for DeoGen boundary fixtures."""
    op = node.get("op")
    if op == "PRESENT":
        val = _lookup_fact(ctx, node["fieldPath"])
        if val is None or (isinstance(val, str) and not val.strip()):
            return "INDETERMINATE"
        return "PASS"

    if op == "DECIMAL_CMP":
        left = _to_decimal(_lookup_fact(ctx, node["leftFieldPath"]))
        if left is None:
            return "INDETERMINATE"
        right = (
            _to_decimal(_lookup_fact(ctx, node["rightFieldPath"]))
            if node.get("rightFieldPath")
            else _to_decimal(node.get("rightLiteral"))
        )
        if right is None:
            return "INDETERMINATE"
        cmp_op = node["operator"]
        tol = _to_decimal(node.get("tolerance")) or Decimal("0")
        ok = {
            "EQ": abs(left - right) <= tol,
            "NEQ": abs(left - right) > tol,
            "GT": left > right,
            "GTE": left >= right,
            "LT": left < right,
            "LTE": left <= right,
        }[cmp_op]
        return "PASS" if ok else "FAIL"

    if op == "IN_SET":
        val = _lookup_fact(ctx, node["fieldPath"])
        if val is None or (isinstance(val, str) and not val.strip()):
            return "INDETERMINATE"
        allowed = {str(x).strip().lower() for x in node.get("allowedValues", [])}
        hit = str(val).strip().lower() in allowed
        if node.get("negate"):
            hit = not hit
        return "PASS" if hit else "FAIL"

    if op == "DATE_WITHIN_DAYS":
        d_later = _lookup_fact(ctx, node["laterFieldPath"])
        d_earlier = _lookup_fact(ctx, node["earlierFieldPath"])
        if not d_later or not d_earlier:
            return "INDETERMINATE"
        try:
            days = (date.fromisoformat(str(d_later)) - date.fromisoformat(str(d_earlier))).days
        except ValueError:
            return "INDETERMINATE"
        return "PASS" if node.get("minDays", 0) <= days <= node["maxDays"] else "FAIL"

    if op == "APR_IRR_CHECK":
        s = _to_decimal(_lookup_fact(ctx, node["sanctionedAmountField"]))
        f_re = _to_decimal(_lookup_fact(ctx, node["feesToReField"])) or Decimal("0")
        f_tp = _to_decimal(_lookup_fact(ctx, node["feesThirdPartyViaReField"])) or Decimal("0")
        epi = _to_decimal(_lookup_fact(ctx, node["epiAmountField"]))
        ten = _to_decimal(_lookup_fact(ctx, node["tenureMonthsField"]))
        stated = _to_decimal(_lookup_fact(ctx, node["statedAprField"]))
        if None in (s, epi, ten, stated):
            return "INDETERMINATE"
        computed = _eval_apr_irr_percent(s, f_re, f_tp, epi, int(ten))
        tol = _to_decimal(node.get("tolerancePercent")) or Decimal("0.10")
        return "PASS" if abs(computed - stated) <= tol else "FAIL"

    if op == "SET_DIFF_EMPTY":
        src = _lookup_fact(ctx, node["sourceSetField"])
        base = _lookup_fact(ctx, node["baselineSetField"])
        if src is None or base is None:
            return "INDETERMINATE"
        diff = {str(x).strip().lower() for x in src} - {str(x).strip().lower() for x in base}
        if not diff:
            return "PASS"
        consent = _lookup_fact(ctx, node["explicitConsentField"])
        return "PASS" if str(consent).lower() == "true" else "FAIL"

    if op == "ALL_OF":
        verdicts = [evaluate_ast_python(c, ctx) for c in node.get("children", [])]
        if "FAIL" in verdicts:
            return "FAIL"
        if "INDETERMINATE" in verdicts:
            return "INDETERMINATE"
        return "PASS"

    if op == "ANY_OF":
        verdicts = [evaluate_ast_python(c, ctx) for c in node.get("children", [])]
        if "PASS" in verdicts:
            return "PASS"
        if "INDETERMINATE" in verdicts:
            return "INDETERMINATE"
        return "FAIL"

    if op == "NOT":
        v = evaluate_ast_python(node["child"], ctx)
        if v == "PASS":
            return "FAIL"
        if v == "FAIL":
            return "PASS"
        return "INDETERMINATE"

    if op == "EXCEPTION_GUARD":
        app_cond = node.get("applicableCondition")
        if app_cond is not None:
            av = evaluate_ast_python(app_cond, ctx)
            if av == "FAIL":
                return "NOT_APPLICABLE_OUT_OF_SCOPE"
            if av == "INDETERMINATE":
                return "INDETERMINATE"
        exc_cond = node.get("unlessException")
        if exc_cond is not None:
            ev = evaluate_ast_python(exc_cond, ctx)
            if ev == "PASS":
                return node.get("effectOnException") or "EXEMPTED"
            if ev == "INDETERMINATE":
                return "INDETERMINATE"
        return evaluate_ast_python(node["complianceCondition"], ctx)

    return "INDETERMINATE"


def evaluate_deogen_fixture(
    applicability_ast: dict[str, Any],
    rule_ast: dict[str, Any],
    fixture: dict[str, Any],
) -> tuple[bool, str]:
    """Evaluate one DeoGen fixture against applicability + rule AST and return (matched, actual_verdict)."""
    ctx = {
        "company_type": fixture.get("company_type", "STATE_LENDER"),
        "target_state": fixture.get("target_state", "MH"),
        "facts": fixture.get("facts", {}),
    }
    app_verdict = evaluate_ast_python(applicability_ast, ctx)
    if app_verdict != "PASS":
        actual = (
            "NOT_APPLICABLE_EXEMPT"
            if app_verdict in ("EXEMPTED", "NOT_APPLICABLE_EXEMPT")
            else ("INDETERMINATE" if app_verdict == "INDETERMINATE" else "NOT_APPLICABLE_OUT_OF_SCOPE")
        )
    else:
        actual = evaluate_ast_python(rule_ast, ctx)
    return actual == fixture.get("expected_verdict"), actual


def check_citation_grounded(quote: str, source_text: str) -> bool:
    q = re.sub(r"\s+", " ", (quote or "").strip().lower())
    s = re.sub(r"\s+", " ", (source_text or "").strip().lower())
    if len(q) < 12:
        return False
    if q in s:
        return True
    ratio = SequenceMatcher(None, q, s).find_longest_match(0, len(q), 0, len(s)).size / max(1, len(q))
    return ratio >= 0.85

