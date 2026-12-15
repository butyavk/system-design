# All six processes share the same Unix sockets.
FROM python:3.15-slim
WORKDIR /lab
COPY replication-lag/requirements.txt .
RUN python -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
COPY replication-lag/run.sh replication-lag/check_replication.py ./
COPY replication-lag/lab/ lab/
COPY replication-lag/panel/ panel/
COPY replication-lag/flow/ flow/
COPY guide/ /guide/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8193
CMD ["./run.sh"]
