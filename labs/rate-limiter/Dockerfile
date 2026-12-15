FROM python:3.12-slim
WORKDIR /lab
COPY rate-limiter/requirements.txt .
RUN python -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
COPY rate-limiter/run.sh rate-limiter/check_limiter.py ./
COPY rate-limiter/lab/ lab/
COPY rate-limiter/panel/ panel/
COPY rate-limiter/flow/ flow/
COPY guide/ /guide/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8196
CMD ["./run.sh"]
