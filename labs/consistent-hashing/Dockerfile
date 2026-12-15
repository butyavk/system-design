FROM python:3.12-slim
WORKDIR /lab
COPY consistent-hashing/requirements.txt .
RUN python -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
COPY consistent-hashing/run.sh .
COPY run-python-panel.sh /run-python-panel.sh
COPY consistent-hashing/panel/ panel/
COPY consistent-hashing/flow/ flow/
COPY guide/ /guide/
ENV PANEL_HOST=0.0.0.0
EXPOSE 8199
CMD ["./run.sh"]
