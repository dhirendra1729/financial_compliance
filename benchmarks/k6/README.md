# Pre-Disbursal Decision Gate `k6` Load Benchmark

Benchmarks `POST /api/v2/decisions/evaluate` against the ADR-007 latency targets:
- Engine core (`gate_engine_latency_ms`): **p99 < 50 ms**
- End-to-end API (`http_req_duration`): **p99 < 150 ms**
- Error rate (`http_req_failed`): **< 0.1%**
- Concurrent idempotency replay + `409` payload-mismatch conflict consistency: **100%**

## Recommended Benchmark Server Settings
```bash
KFS_RATE_LIMIT_ENABLED=false \
HIKARI_MAX_POOL_SIZE=32 \
mvn -f services/spring-core/pom.xml spring-boot:run
```

## Running
```bash
chmod +x benchmarks/k6/run_gate_bench.sh
TARGET_RPS=1000 DURATION=30s ./benchmarks/k6/run_gate_bench.sh
```
Uses native `k6` if installed, otherwise falls back automatically to `grafana/k6` via Docker.

