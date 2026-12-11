FROM python:3.12-slim
WORKDIR /lab
COPY requirements.txt .
RUN python -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
COPY run.sh check_premiere.py ./
COPY lab/ lab/
COPY panel/ panel/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8197
CMD ["./run.sh"]
