# The panel and the pod processes it starts share one container.
FROM python:3.15-slim
WORKDIR /lab
COPY kubernetes-rollout/requirements.txt .
RUN python -m venv .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
COPY kubernetes-rollout/run.sh kubernetes-rollout/check_rollout.py ./
COPY kubernetes-rollout/lab/ lab/
COPY kubernetes-rollout/panel/ panel/
COPY kubernetes-rollout/flow/ flow/
COPY guide/ /guide/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8204
CMD ["./run.sh"]
