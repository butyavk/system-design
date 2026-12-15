FROM python:3.15-slim
WORKDIR /lab
COPY queues-back-pressure/requirements.txt .
RUN python -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
COPY queues-back-pressure/run.sh queues-back-pressure/check_queues.py ./
COPY queues-back-pressure/lab/ lab/
COPY queues-back-pressure/panel/ panel/
COPY queues-back-pressure/flow/ flow/
COPY guide/ /guide/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8194
CMD ["./run.sh"]
