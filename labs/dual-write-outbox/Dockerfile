# All five processes share the same Unix sockets.
FROM python:3.15-slim
WORKDIR /lab
COPY dual-write-outbox/requirements.txt .
RUN python -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
COPY dual-write-outbox/run.sh dual-write-outbox/check_outbox.py ./
COPY dual-write-outbox/lab/ lab/
COPY dual-write-outbox/panel/ panel/
COPY dual-write-outbox/flow/ flow/
COPY guide/ /guide/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8192
CMD ["./run.sh"]
