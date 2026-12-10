# One container runs all six processes: they share one SQLite file.
FROM python:3.12-slim
WORKDIR /lab
COPY requirements.txt .
RUN python -m venv .venv && .venv/bin/pip install -q --disable-pip-version-check -r requirements.txt
COPY . .
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8090
CMD ["./run.sh"]
