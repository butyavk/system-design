FROM python:3.12-slim
WORKDIR /lab
COPY video-premiere-cdn/requirements.txt .
RUN python -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
COPY video-premiere-cdn/run.sh video-premiere-cdn/check_premiere.py ./
COPY video-premiere-cdn/lab/ lab/
COPY video-premiere-cdn/panel/ panel/
COPY video-premiere-cdn/flow/ flow/
COPY guide/ /guide/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8197
CMD ["./run.sh"]
