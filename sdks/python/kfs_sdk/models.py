from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

OverallVerdict = Literal["PASS", "FAIL", "INDETERMINATE", "HOLD_FOR_REVIEW", "NOT_APPLICABLE"]


class DecisionEvaluateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    company_id: str = Field(alias="companyId")
    company_type: str = Field(alias="companyType")
    operating_states: list[str] = Field(default_factory=list, alias="operatingStates")
    target_state: str | None = Field(default=None, alias="targetState")
    as_of_date: str | None = Field(default=None, alias="asOfDate")
    country_code: str | None = Field(default=None, alias="countryCode")
    subdivision_code: str | None = Field(default=None, alias="subdivisionCode")
    regulator_code: str | None = Field(default=None, alias="regulatorCode")
    entity_tier: str | None = Field(default=None, alias="entityTier")
    currency_code: str | None = Field(default=None, alias="currencyCode")
    sponsor_org_id: str | None = Field(default=None, alias="sponsorOrgId")
    hold_on_indeterminate: bool | None = Field(default=True, alias="holdOnIndeterminate")
    customer_pseudonym_token: str | None = Field(default=None, alias="customerPseudonymToken")
    chain_id: str | None = Field(default=None, alias="chainId")
    facts: dict[str, Any] = Field(default_factory=dict)


class DecisionEvaluateResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    decision_id: str | None = Field(default=None, alias="decisionId")
    idempotency_key: str = Field(alias="idempotencyKey")
    overall_verdict: OverallVerdict = Field(alias="overallVerdict")
    replayed: bool = False
    latency_ms: int = Field(default=0, alias="latencyMs")
    as_of_date: str = Field(alias="asOfDate")
    audit_event_id: str | None = Field(default=None, alias="auditEventId")
    chain_id: str | None = Field(default=None, alias="chainId")
    rules_evaluated: int = Field(default=0, alias="rulesEvaluated")
    results: list[dict[str, Any]] = Field(default_factory=list)
    waived_rule_ids: list[str] = Field(default_factory=list, alias="waivedRuleIds")
    active_waiver_ids: list[str] = Field(default_factory=list, alias="activeWaiverIds")
    opened_case_ids: list[str] = Field(default_factory=list, alias="openedCaseIds")
    fallback_triggered: bool = Field(default=False, alias="fallbackTriggered")

