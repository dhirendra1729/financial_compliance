# `kfs-compliance-sdk`

Typed sync & async Python SDK for the Code-as-Auditor Pre-Disbursal Decision Gate (`POST /api/v2/decisions/evaluate`) and signed webhook verification (`X-Kfs-Signature-256`).

```python
from kfs_sdk import DecisionEvaluateRequest, KfsDecisionClient, verify_webhook_signature

with KfsDecisionClient(
    base_url="https://compliance.example.com",
    bearer_token="...",
    fail_closed_fallback="HOLD_FOR_REVIEW",
) as client:
    verdict = client.evaluate(
        DecisionEvaluateRequest(
            companyId="NBFC-1",
            companyType="RBI_NBFC",
            countryCode="IN",
            regulatorCode="RBI",
            facts={"sanctioned_amount": 20000, "stated_apr_pct": 17.10},
        )
    )
```

