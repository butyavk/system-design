FROM python:3.15-slim
WORKDIR /lab
COPY news-feed-fan-out/requirements.txt .
RUN python -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
COPY news-feed-fan-out/run.sh news-feed-fan-out/check_feed.py ./
COPY news-feed-fan-out/lab/ lab/
COPY news-feed-fan-out/panel/ panel/
COPY news-feed-fan-out/flow/ flow/
COPY guide/ /guide/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8195
CMD ["./run.sh"]
