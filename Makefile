.PHONY: venv test-python test-java spike-pdf spike-qwen up up-airgap down verify

VENV := .venv
PYTHON := $(VENV)/bin/python
PIP := $(VENV)/bin/pip

venv:
	python3 -m venv $(VENV)
	$(PIP) install --upgrade pip
	$(PIP) install -e "services/python-llm[dev]"

test-python:
	cd services/python-llm && ../../$(VENV)/bin/pytest -v

test-java:
	cd services/spring-core && mvn test

spike-pdf:
	$(PYTHON) spikes/annex_pdf_eval.py

spike-qwen:
	$(PYTHON) spikes/qwen_schema_bench.py

up:
	docker compose up -d --build

up-airgap:
	COMPLIANCE_LLM_MODE=AIRGAPPED docker compose --profile airgap-container up -d --build

down:
	docker compose down

verify: test-python test-java
	curl -sf http://localhost:8080/actuator/health
	curl -sf http://localhost:8080/api/v1/system/health

