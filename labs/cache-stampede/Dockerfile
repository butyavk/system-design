# All processes share the same Unix sockets.
FROM python:3.15-slim
WORKDIR /lab
COPY cache-stampede/requirements.txt .
RUN python -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
COPY cache-stampede/run.sh cache-stampede/check_stampede.py cache-stampede/sample_model.py ./
COPY cache-stampede/lab/ lab/
COPY cache-stampede/panel/ panel/
COPY cache-stampede/flow/ flow/
COPY guide/ /guide/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8191
CMD ["./run.sh"]
