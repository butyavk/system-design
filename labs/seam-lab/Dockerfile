# One container runs all six processes: they share one SQLite file.
FROM python:3.15-slim
WORKDIR /lab
COPY seam-lab/requirements.txt .
RUN python -m venv .venv && .venv/bin/pip install -q --disable-pip-version-check -r requirements.txt
COPY seam-lab/. .
COPY guide/ /guide/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8090
CMD ["./run.sh"]
