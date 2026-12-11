# All six processes share the same Unix sockets.
FROM python:3.15-slim
WORKDIR /lab
COPY requirements.txt .
RUN python -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
COPY run.sh check_replication.py ./
COPY lab/ lab/
COPY panel/ panel/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8193
CMD ["./run.sh"]
