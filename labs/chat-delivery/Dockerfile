FROM python:3.12-slim
WORKDIR /lab
COPY chat-delivery/requirements.txt .
RUN python -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
COPY chat-delivery/run.sh .
COPY run-python-panel.sh /run-python-panel.sh
COPY chat-delivery/panel/ panel/
COPY chat-delivery/flow/ flow/
COPY guide/ /guide/
ENV PANEL_HOST=0.0.0.0
EXPOSE 8200
CMD ["./run.sh"]
