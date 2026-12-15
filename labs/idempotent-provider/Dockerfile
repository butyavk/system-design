FROM python:3.12-slim
WORKDIR /lab
COPY idempotent-provider/run.sh idempotent-provider/check_provider.py ./
COPY idempotent-provider/lab/ lab/
COPY idempotent-provider/panel/ panel/
COPY idempotent-provider/flow/ flow/
COPY guide/ /guide/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8202
CMD ["./run.sh"]
