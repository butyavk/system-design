# All three processes share the same Unix sockets.
FROM python:3.15-slim
WORKDIR /lab
COPY retry-storm/requirements.txt .
RUN python -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
COPY retry-storm/run.sh retry-storm/check_storm.py ./
COPY retry-storm/backend/ backend/
COPY retry-storm/frontend/ frontend/
COPY retry-storm/lab/ lab/
COPY retry-storm/panel/ panel/
COPY retry-storm/flow/ flow/
COPY guide/ /guide/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8190
CMD ["./run.sh"]
