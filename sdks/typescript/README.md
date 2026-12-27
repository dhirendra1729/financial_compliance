# `@code-as-auditor/sdk`

Zero-dependency TypeScript/Node 20+ client for the Code-as-Auditor Pre-Disbursal Decision Gate (`POST /api/v2/decisions/evaluate`) and signed outbound webhook verification (`X-Kfs-Signature-256`).

```ts
import { KfsDecisionClient, verifyWebhookSignature } from "@code-as-auditor/sdk";

const client = new KfsDecisionClient({
  baseUrl: "https://compliance.example.com",
  bearerToken: process.env.KFS_API_TOKEN!,
  failClosedFallback: "HOLD_FOR_REVIEW",
});

const verdict = await client.evaluate({
  companyId: "NBFC-1",
  companyType: "RBI_NBFC",
  countryCode: "IN",
  regulatorCode: "RBI",
  facts: { sanctioned_amount: 20000, stated_apr_pct: 17.10 },
});

const valid = verifyWebhookSignature(rawBody, req.headers["x-kfs-signature-256"], process.env.KFS_WEBHOOK_SECRET!);
```

