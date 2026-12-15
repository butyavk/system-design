FROM python:3.12-slim
WORKDIR /lab
COPY kafka-partitions/requirements.txt .
RUN python -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
COPY kafka-partitions/run.sh kafka-partitions/check_stream.py ./
COPY kafka-partitions/lab/ lab/
COPY kafka-partitions/panel/ panel/
COPY kafka-partitions/flow/ flow/
COPY guide/ /guide/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8198
CMD ["./run.sh"]
