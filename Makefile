.PHONY: venv test-python test-java test-tessera test-web test-integration dev-web spike-pdf spike-qwen spike-jmh spike-compile up-pg up up-airgap down verify

VENV := .venv
PYTHON := $(VENV)/bin/python
PIP := $(VENV)/bin/pip

venv:
	python3 -m venv $(VENV)
	$(PIP) install --upgrade pip
	$(PIP) install --index-url https://download.pytorch.org/whl/cpu torch torchvision
	$(PIP) install -e "services/python-llm[dev]"

test-python:
	cd services/python-llm && ../../$(VENV)/bin/pytest -v

test-java:
	cd services/spring-core && mvn -B test

test-tessera:
	cd services/tessera-anchor && go test -v ./...

test-web:
	cd apps/web-dashboard && npm test && npm run build

dev-web:
	cd apps/web-dashboard && npm run dev

test-integration:
	docker compose up -d postgres
	cd services/spring-core && mvn -B test -Dgroups=integration -Dtest.excluded.groups=none

spike-pdf:
	$(PYTHON) spikes/annex_pdf_eval.py

spike-qwen:
	$(PYTHON) spikes/qwen_schema_bench.py

spike-jmh:
	cd spikes/jmh_rule_eval && mvn -q package && java -Xms256m -Xmx512m -jar target/benchmarks.jar

spike-compile:
	$(PYTHON) spikes/compile_accuracy_bench.py

bench-m2:
	$(PYTHON) evals/multi_jurisdiction_doc_bench.py

up-pg:
	docker compose up -d postgres

up:
	docker compose up -d --build

up-airgap:
	COMPLIANCE_LLM_MODE=AIRGAPPED docker compose --profile airgap-container up -d --build

down:
	docker compose down

verify: test-python test-java
	curl -sf http://localhost:8080/actuator/health
	curl -sf http://localhost:8080/api/v1/system/health
