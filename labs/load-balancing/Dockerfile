FROM python:3.12-slim
WORKDIR /lab
COPY load-balancing/requirements.txt .
RUN python -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
COPY load-balancing/run.sh load-balancing/check_balancing.py ./
COPY load-balancing/lab/ lab/
COPY load-balancing/panel/ panel/
COPY load-balancing/flow/ flow/
COPY guide/ /guide/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8203
CMD ["./run.sh"]
