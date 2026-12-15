FROM python:3.12-slim
WORKDIR /lab
COPY ticket-oversell/run.sh ticket-oversell/check_sale.py ./
COPY ticket-oversell/lab/ lab/
COPY ticket-oversell/panel/ panel/
COPY ticket-oversell/flow/ flow/
COPY guide/ /guide/
ENV NO_OPEN=1 PANEL_HOST=0.0.0.0
EXPOSE 8201
CMD ["./run.sh"]
