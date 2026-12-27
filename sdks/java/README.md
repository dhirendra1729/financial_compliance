# `kfs-decision-sdk` (Java)

Thin Java 21+ SDK for the Code-as-Auditor Pre-Disbursal Decision Gate (`POST /api/v2/decisions/evaluate`) and signed webhook verification (`X-Kfs-Signature-256`).

```java
var client = new KfsDecisionClient(
    "https://compliance.example.com",
    System.getenv("KFS_API_TOKEN"),
    Duration.ofSeconds(5),
    2,
    50L,
    KfsDecisionClient.FailClosedFallback.HOLD_FOR_REVIEW
);
var verdict = client.evaluate(DecisionEvaluateRequest.minimal("NBFC-1", "RBI_NBFC", Map.of("stated_apr_pct", 17.10)));
```

