"""Offline Z3 consistency verification and MaxSMT remediation over RuleNode ASTs."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date
from fractions import Fraction
from typing import Any

import z3

_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_MIN_DATE_ORDINAL = date.min.toordinal()
_MAX_DATE_ORDINAL = date.max.toordinal()
_EFFECTIVE_APR_KERNELS = frozenset({"EU_CCD_EFFECTIVE_APR", "SHARIA_PROFIT_RATE"})
_PERIODS_PER_YEAR: dict[str, int] = {
    "MONTHLY": 12,
    "SEMI_MONTHLY": 24,
    "BI_WEEKLY": 26,
    "WEEKLY": 52,
    "DAILY": 365,
    "QUARTERLY": 4,
    "ANNUALLY": 1,
    "IRREGULAR": 12,
}
_MAX_COMPOUND_DEGREE = 26


def _parse_iso_date_ordinal(raw: Any) -> int | None:
    if not isinstance(raw, str) or not _ISO_DATE_RE.fullmatch(raw.strip()):
        return None
    try:
        return date.fromisoformat(raw.strip()).toordinal()
    except (ValueError, OverflowError):
        return None


def _ordinal_to_iso_date(raw: float | int) -> str | None:
    try:
        ordinal = int(round(float(raw)))
    except (ValueError, OverflowError, TypeError):
        return None
    if _MIN_DATE_ORDINAL <= ordinal <= _MAX_DATE_ORDINAL:
        return date.fromordinal(ordinal).isoformat()
    return None


@dataclass(slots=True)
class RuleAstSpec:
    rule_id: str
    version_num: int = 1
    jurisdiction: str | None = None
    applicability_ast: dict[str, Any] | None = None
    rule_ast: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class Z3VerifyResult:
    status: str  # SAT | UNSAT_CONFLICT | ERROR
    satisfiable: bool
    conflicting_rule_ids: list[str]
    witness_model: dict[str, Any]
    regression_witness: dict[str, Any] | None = None
    detail: str = ""
    solver_coverage: str = "EXACT"  # EXACT | OVER_APPROXIMATED
    over_approximated_ops: list[str] = field(default_factory=list)


@dataclass(slots=True)
class MaxSmtRemediationResult:
    status: str  # OPTIMAL | UNSAT | ALREADY_COMPLIANT | ERROR
    recommended_changes: dict[str, dict[str, Any]]
    remediated_facts: dict[str, Any]
    detail: str = ""
    solver_coverage: str = "EXACT"  # EXACT | OVER_APPROXIMATED
    over_approximated_ops: list[str] = field(default_factory=list)


class _AstZ3Compiler:
    """Translates closed RuleNode JSON ASTs into typed Z3 expressions."""

    def __init__(self) -> None:
        self.reals: dict[str, z3.ArithRef] = {}
        self.strings: dict[str, z3.SeqRef] = {}
        self.presences: dict[str, z3.BoolRef] = {}
        self.bools: dict[str, z3.BoolRef] = {}
        self.date_fields: set[str] = set()
        self.over_approximated_ops: set[str] = set()

    def _real(self, field_path: str) -> z3.ArithRef:
        if field_path not in self.reals:
            self.reals[field_path] = z3.Real(f"num::{field_path}")
        return self.reals[field_path]

    def _str(self, field_path: str) -> z3.SeqRef:
        if field_path not in self.strings:
            self.strings[field_path] = z3.String(f"str::{field_path}")
        return self.strings[field_path]

    def _present(self, field_path: str) -> z3.BoolRef:
        if field_path not in self.presences:
            self.presences[field_path] = z3.Bool(f"present::{field_path}")
        return self.presences[field_path]

    def _bool(self, name: str) -> z3.BoolRef:
        if name not in self.bools:
            self.bools[name] = z3.Bool(f"flag::{name}")
        return self.bools[name]

    @staticmethod
    def _to_real_val(raw: Any) -> z3.RatNumRef:
        return z3.RealVal(str(Fraction(str(raw))))

    def compile_node(self, node: dict[str, Any] | None) -> z3.BoolRef:
        if not node:
            return z3.BoolVal(True)
        op = node.get("op")
        node_id = node.get("nodeId") or "node"

        if op == "ALL_OF":
            children = [self.compile_node(c) for c in (node.get("children") or [])]
            return z3.And(*children) if children else z3.BoolVal(True)

        if op == "ANY_OF":
            children = [self.compile_node(c) for c in (node.get("children") or [])]
            return z3.Or(*children) if children else z3.BoolVal(False)

        if op == "NOT":
            return z3.Not(self.compile_node(node.get("child")))

        if op == "EXCEPTION_GUARD":
            app = self.compile_node(node.get("applicableCondition"))
            comp = self.compile_node(node.get("complianceCondition"))
            unless_exc = node.get("unlessException")
            if unless_exc is not None:
                exc = self.compile_node(unless_exc)
                return z3.Implies(z3.And(app, z3.Not(exc)), comp)
            return z3.Implies(app, comp)

        if op == "PRESENT":
            fp = node["fieldPath"]
            return self._present(fp)

        if op == "DECIMAL_CMP":
            left_fp = node["leftFieldPath"]
            left_var = self._real(left_fp)
            cmp_op = (node.get("operator") or "EQ").upper()
            tol_raw = node.get("tolerance")
            tol = self._to_real_val(tol_raw) if tol_raw is not None else z3.RealVal(0)

            right_fp = node.get("rightFieldPath")
            if right_fp:
                right_expr: z3.ArithRef = self._real(right_fp)
                present_guard = z3.And(self._present(left_fp), self._present(right_fp))
            else:
                right_literal = node.get("rightLiteral")
                if right_literal is None:
                    return z3.BoolVal(False)
                right_expr = self._to_real_val(right_literal)
                present_guard = self._present(left_fp)

            if cmp_op == "EQ":
                if tol_raw is not None:
                    cmp_expr = z3.And(left_var >= right_expr - tol, left_var <= right_expr + tol)
                else:
                    cmp_expr = left_var == right_expr
            elif cmp_op == "NEQ":
                cmp_expr = left_var != right_expr
            elif cmp_op == "GT":
                cmp_expr = left_var > right_expr
            elif cmp_op == "GTE":
                cmp_expr = left_var >= right_expr
            elif cmp_op == "LT":
                cmp_expr = left_var < right_expr
            elif cmp_op == "LTE":
                cmp_expr = left_var <= right_expr
            else:
                self.over_approximated_ops.add("UNSUPPORTED_CMP")
                cmp_expr = self._bool(f"unsupported_cmp_{node_id}")
            return z3.And(present_guard, cmp_expr)

        if op == "IN_SET":
            fp = node["fieldPath"]
            allowed = node.get("allowedValues") or []
            negate = bool(node.get("negate", False))
            s_var = self._str(fp)
            in_expr = (
                z3.Or(*[s_var == z3.StringVal(str(v)) for v in allowed])
                if allowed
                else z3.BoolVal(False)
            )
            cond = z3.Not(in_expr) if negate else in_expr
            return z3.And(self._present(fp), cond)

        if op == "DATE_WITHIN_DAYS":
            later_fp = node["laterFieldPath"]
            earlier_fp = node["earlierFieldPath"]
            self.date_fields.add(later_fp)
            self.date_fields.add(earlier_fp)
            min_days = int(node.get("minDays", 0))
            max_days = int(node.get("maxDays", 36500))
            later_var = self._real(later_fp)
            earlier_var = self._real(earlier_fp)
            diff = later_var - earlier_var
            return z3.And(
                self._present(later_fp),
                self._present(earlier_fp),
                z3.IsInt(later_var),
                z3.IsInt(earlier_var),
                later_var >= z3.RealVal(_MIN_DATE_ORDINAL),
                later_var <= z3.RealVal(_MAX_DATE_ORDINAL),
                earlier_var >= z3.RealVal(_MIN_DATE_ORDINAL),
                earlier_var <= z3.RealVal(_MAX_DATE_ORDINAL),
                diff >= z3.RealVal(min_days),
                diff <= z3.RealVal(max_days),
            )

        if op == "APR_IRR_CHECK":
            self.over_approximated_ops.add("APR_IRR_CHECK")
            stated_fp = node.get("statedAprField") or "stated_apr_percent"
            tol_raw = node.get("tolerancePercent", 0.25)
            tol = self._to_real_val(tol_raw)
            implied_var = self._real(f"__implied_apr::{node_id}")
            stated_var = self._real(stated_fp)
            constraints: list[z3.BoolRef] = [
                self._present(stated_fp),
                stated_var >= 0,
                implied_var >= 0,
                stated_var >= implied_var - tol,
                stated_var <= implied_var + tol,
            ]

            sanctioned_fp = node.get("sanctionedAmountField")
            epi_fp = node.get("epiAmountField")
            tenure_fp = node.get("tenureMonthsField")
            if sanctioned_fp and epi_fp and tenure_fp:
                fees_re_fp = node.get("feesToReField")
                fees_3p_fp = node.get("feesThirdPartyViaReField")
                fees_re_expr: z3.ArithRef = (
                    z3.If(self._present(fees_re_fp), self._real(fees_re_fp), z3.RealVal(0))
                    if fees_re_fp
                    else z3.RealVal(0)
                )
                fees_3p_expr: z3.ArithRef = (
                    z3.If(self._present(fees_3p_fp), self._real(fees_3p_fp), z3.RealVal(0))
                    if fees_3p_fp
                    else z3.RealVal(0)
                )
                sanctioned_var = self._real(sanctioned_fp)
                epi_var = self._real(epi_fp)
                tenure_var = self._real(tenure_fp)
                net_disbursed = sanctioned_var - fees_re_expr - fees_3p_expr
                total_cost = epi_var * tenure_var - net_disbursed
                denom = net_disbursed * tenure_var

                # Sound over-approximation for equal-installment amortizing APR:
                # For periodic rate r (total_cost = epi * n - net_disbursed, denom = net_disbursed * n):
                #   total_cost / denom <= r < min(2 * total_cost / denom, epi / net_disbursed)
                # (1) Nominal kernels (RBI_NOMINAL_IRR, US_REG_Z_ACTUARIAL): APR = p * 100 * r.
                # (2) Effective compound kernels (EU_CCD_EFFECTIVE_APR, SHARIA_PROFIT_RATE):
                #     APR = ((1 + r)^p - 1) * 100, which can exceed 2 * flat_rate even at ~20% nominal APR.
                kernel_id = str(node.get("kernelId") or "RBI_NOMINAL_IRR").strip().upper()
                freq_code = str(node.get("paymentFrequency") or "MONTHLY").strip().upper()
                periods_per_year = _PERIODS_PER_YEAR.get(freq_code, 12)
                is_effective = kernel_id in _EFFECTIVE_APR_KERNELS

                if is_effective:
                    if periods_per_year <= _MAX_COMPOUND_DEGREE:
                        r_var = self._real(f"__periodic_r::{node_id}")
                        pos_bound = z3.And(
                            r_var >= 0,
                            r_var * denom >= total_cost,
                            r_var * denom <= z3.RealVal(2) * total_cost,
                            r_var * net_disbursed <= epi_var,
                            implied_var == ((z3.RealVal(1) + r_var) ** periods_per_year - z3.RealVal(1))
                            * z3.RealVal(100),
                        )
                    else:
                        # Sound Bernoulli lower bound avoiding high-degree polynomial blowup for DAILY compounding.
                        pos_bound = (
                            implied_var * denom >= z3.RealVal(periods_per_year * 100) * total_cost
                        )
                else:
                    pos_bound = z3.And(
                        implied_var * denom >= z3.RealVal(periods_per_year * 100) * total_cost,
                        implied_var * denom <= z3.RealVal(periods_per_year * 200) * total_cost,
                        implied_var * net_disbursed <= z3.RealVal(periods_per_year * 100) * epi_var,
                    )

                bound_expr = z3.And(
                    sanctioned_var > 0,
                    tenure_var > 0,
                    net_disbursed > 0,
                    epi_var >= 0,
                    z3.Implies(total_cost <= 0, implied_var == 0),
                    z3.Implies(total_cost > 0, pos_bound),
                )
                constraints.append(
                    z3.Implies(
                        z3.And(
                            self._present(sanctioned_fp),
                            self._present(epi_fp),
                            self._present(tenure_fp),
                        ),
                        bound_expr,
                    )
                )

            return z3.And(*constraints)

        if op == "SET_DIFF_EMPTY":
            self.over_approximated_ops.add("SET_DIFF_EMPTY")
            src = node.get("sourceSetField") or "source_set"
            base = node.get("baselineSetField") or "baseline_set"
            return z3.And(
                self._present(src),
                self._present(base),
                self._bool(f"set_diff_empty::{node_id}"),
            )

        self.over_approximated_ops.add("CEL_LEAF" if op in (None, "CEL_LEAF") else f"UNKNOWN_OP:{op}")
        return self._bool(f"cel::{node_id}")

    def compile_rule_obligation(self, spec: RuleAstSpec) -> z3.BoolRef:
        rule_expr = self.compile_node(spec.rule_ast)
        if spec.applicability_ast:
            app_expr = self.compile_node(spec.applicability_ast)
            return z3.Implies(app_expr, rule_expr)
        return rule_expr

    def extract_model(self, model: z3.ModelRef) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for fp, sym in sorted(self.reals.items()):
            if fp.startswith("__implied_apr::") or fp.startswith("__periodic_r::"):
                continue
            val = model.eval(sym, model_completion=False)
            if z3.is_rational_value(val):
                frac = Fraction(val.numerator_as_long(), val.denominator_as_long())
                try:
                    as_float = float(frac)
                except OverflowError:
                    continue
                if fp in self.date_fields:
                    iso_val = _ordinal_to_iso_date(as_float)
                    if iso_val is not None:
                        out[fp] = iso_val
                        continue
                out[fp] = round(as_float, 4)
        for fp, sym in sorted(self.strings.items()):
            val = model.eval(sym, model_completion=False)
            if z3.is_string_value(val):
                out[fp] = val.as_string()
        for fp, sym in sorted(self.presences.items()):
            if fp in out:
                continue
            val = model.eval(sym, model_completion=False)
            if z3.is_true(val):
                out[fp] = True
            elif z3.is_false(val):
                out[fp] = False
        return out


def verify_rules_consistency(
    rules: list[RuleAstSpec],
    baseline_rules: list[RuleAstSpec] | None = None,
    assume_applicable: bool = True,
) -> Z3VerifyResult:
    """Verify rule-set satisfiability (with unsat cores) and optional v1->v2 divergence."""
    compiler = _AstZ3Compiler()
    solver = z3.Solver()
    solver.set("timeout", 5000)

    rule_exprs: list[tuple[str, z3.BoolRef]] = []
    for spec in rules:
        if assume_applicable and spec.applicability_ast:
            app_expr = compiler.compile_node(spec.applicability_ast)
            solver.assert_and_track(app_expr, f"app::{spec.rule_id}::v{spec.version_num}")
        expr = compiler.compile_rule_obligation(spec)
        track = f"{spec.rule_id}::v{spec.version_num}"
        solver.assert_and_track(expr, track)
        rule_exprs.append((track, expr))

    check_res = solver.check()
    over_approx = sorted(compiler.over_approximated_ops)
    coverage = "OVER_APPROXIMATED" if over_approx else "EXACT"
    if check_res == z3.unsat:
        core_names = []
        for c in solver.unsat_core():
            parts = str(c).split("::")
            core_names.append(parts[1] if parts[0] == "app" and len(parts) > 1 else parts[0])
        deduped = list(dict.fromkeys(core_names))
        return Z3VerifyResult(
            status="UNSAT_CONFLICT",
            satisfiable=False,
            conflicting_rule_ids=deduped,
            witness_model={},
            detail=f"Conflicting constraints among rules: {', '.join(deduped)}",
            solver_coverage=coverage,
            over_approximated_ops=over_approx,
        )
    if check_res != z3.sat:
        return Z3VerifyResult(
            status="ERROR",
            satisfiable=False,
            conflicting_rule_ids=[],
            witness_model={},
            detail=f"Z3 solver returned {check_res}",
            solver_coverage=coverage,
            over_approximated_ops=over_approx,
        )

    witness = compiler.extract_model(solver.model())
    regression_witness: dict[str, Any] | None = None

    if baseline_rules:
        diff_solver = z3.Solver()
        diff_solver.set("timeout", 5000)
        base_exprs = [compiler.compile_rule_obligation(r) for r in baseline_rules]
        cand_exprs = [compiler.compile_rule_obligation(r) for r in rules]
        if assume_applicable:
            for r in rules + baseline_rules:
                if r.applicability_ast:
                    diff_solver.add(compiler.compile_node(r.applicability_ast))
        diff_solver.add(z3.And(*base_exprs))
        diff_solver.add(z3.Not(z3.And(*cand_exprs)))
        if diff_solver.check() == z3.sat:
            regression_witness = compiler.extract_model(diff_solver.model())
        over_approx = sorted(compiler.over_approximated_ops)
        coverage = "OVER_APPROXIMATED" if over_approx else "EXACT"

    return Z3VerifyResult(
        status="SAT",
        satisfiable=True,
        conflicting_rule_ids=[],
        witness_model=witness,
        regression_witness=regression_witness,
        detail="Rule set is jointly consistent (SAT)."
        + (" Formal baseline->candidate divergence witness discovered." if regression_witness else ""),
        solver_coverage=coverage,
        over_approximated_ops=over_approx,
    )


def compute_maxsmt_remediation(
    rules: list[RuleAstSpec],
    current_facts: dict[str, Any],
    immutable_fields: list[str] | None = None,
) -> MaxSmtRemediationResult:
    """Find minimal changes to current_facts so every applicable rule in rules becomes SAT."""
    compiler = _AstZ3Compiler()
    opt = z3.Optimize()
    opt.set("timeout", 5000)
    immutable = set(immutable_fields or [])

    for spec in rules:
        opt.add(compiler.compile_rule_obligation(spec))

    over_approx = sorted(compiler.over_approximated_ops)
    coverage = "OVER_APPROXIMATED" if over_approx else "EXACT"

    # Populate solver awareness of fields present in current_facts
    deltas: list[z3.ArithRef] = []
    for fp, raw_val in current_facts.items():
        if raw_val is None:
            continue
        opt.add(compiler._present(fp))

        if isinstance(raw_val, bool):
            continue
        if fp in compiler.date_fields and isinstance(raw_val, str):
            ordinal = _parse_iso_date_ordinal(raw_val)
            if ordinal is None:
                if fp in immutable:
                    return MaxSmtRemediationResult(
                        status="UNSAT",
                        recommended_changes={},
                        remediated_facts=dict(current_facts),
                        detail=f"Invalid ISO date for immutable field '{fp}'.",
                        solver_coverage=coverage,
                        over_approximated_ops=over_approx,
                    )
                continue
            var = compiler._real(fp)
            cur = z3.RealVal(ordinal)
            if fp in immutable:
                opt.add(var == cur)
            else:
                opt.add_soft(var == cur, weight=100, id="preserve_fields")
                delta = z3.If(var >= cur, var - cur, cur - var)
                deltas.append(delta)
            continue
        if isinstance(raw_val, (int, float)):
            var = compiler._real(fp)
            cur = compiler._to_real_val(raw_val)
            if fp in immutable:
                opt.add(var == cur)
            else:
                opt.add_soft(var == cur, weight=100, id="preserve_fields")
                delta = z3.If(var >= cur, var - cur, cur - var)
                deltas.append(delta)
        elif isinstance(raw_val, str):
            s_var = compiler._str(fp)
            s_cur = z3.StringVal(raw_val)
            if fp in immutable:
                opt.add(s_var == s_cur)
            else:
                opt.add_soft(s_var == s_cur, weight=100, id="preserve_fields")

    for fp, p_var in compiler.presences.items():
        if fp not in current_facts or current_facts[fp] is None:
            if fp in immutable:
                opt.add(z3.Not(p_var))
            else:
                opt.add_soft(z3.Not(p_var), weight=50, id="preserve_presence")

    if deltas:
        opt.minimize(z3.Sum(*deltas))

    res = opt.check()
    if res == z3.unsat:
        return MaxSmtRemediationResult(
            status="UNSAT",
            recommended_changes={},
            remediated_facts=dict(current_facts),
            detail="No valid remediation exists given immutable constraints and active rules.",
            solver_coverage=coverage,
            over_approximated_ops=over_approx,
        )
    if res != z3.sat:
        return MaxSmtRemediationResult(
            status="ERROR",
            recommended_changes={},
            remediated_facts=dict(current_facts),
            detail=f"MaxSMT optimizer returned {res}",
            solver_coverage=coverage,
            over_approximated_ops=over_approx,
        )

    model = opt.model()
    solved = compiler.extract_model(model)
    remediated = dict(current_facts)
    changes: dict[str, dict[str, Any]] = {}

    for fp, new_val in solved.items():
        old_val = current_facts.get(fp)
        if fp in immutable:
            continue
        if isinstance(old_val, (int, float)) and isinstance(new_val, (int, float)):
            if abs(float(old_val) - float(new_val)) > 1e-6:
                changes[fp] = {"from": old_val, "to": new_val}
                remediated[fp] = new_val
        elif old_val is None and new_val is not None:
            changes[fp] = {"from": None, "to": new_val}
            remediated[fp] = new_val
        elif isinstance(old_val, str) and isinstance(new_val, str) and old_val != new_val:
            changes[fp] = {"from": old_val, "to": new_val}
            remediated[fp] = new_val

    status_label = "ALREADY_COMPLIANT" if not changes else "OPTIMAL"
    return MaxSmtRemediationResult(
        status=status_label,
        recommended_changes=changes,
        remediated_facts=remediated,
        detail=(
            "Facts already satisfy all rules."
            if not changes
            else f"Found minimal remediation touching {len(changes)} field(s)."
        ),
        solver_coverage=coverage,
        over_approximated_ops=over_approx,
    )
