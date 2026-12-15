"""The real Deployment YAML equivalent to a run's settings.

The model runs TIME_SCALE times faster, so every model millisecond value is
multiplied by TIME_SCALE and printed in seconds.
"""
import sys

from . import config as c


def seconds(ms):
    return ms * c.TIME_SCALE // 1000


def deployment(settings):
    lines = [
        "apiVersion: apps/v1",
        "kind: Deployment",
        "metadata:",
        "  name: shop-api",
        "spec:",
        f"  replicas: {c.REPLICAS}",
    ]
    if settings["min_ready"]:
        lines.append(f"  minReadySeconds: {seconds(c.MIN_READY_MS)}")
    lines += [
        f"  progressDeadlineSeconds: {seconds(c.PROGRESS_DEADLINE_MS)}",
        "  strategy:",
        "    type: RollingUpdate",
        "    rollingUpdate:",
        f"      maxSurge: {c.MAX_SURGE}",
        f"      maxUnavailable: {c.MAX_UNAVAILABLE}",
        "  selector:",
        "    matchLabels: {app: shop-api}",
        "  template:",
        "    metadata:",
        "      labels: {app: shop-api}",
        "    spec:",
        f"      terminationGracePeriodSeconds: {seconds(c.GRACE_MS)}",
        "      containers:",
        "      - name: api",
        "        image: registry.example/shop-api:v2",
        "        ports: [{containerPort: 8080}]",
        "        resources:",
        f"          requests: {{cpu: {c.CPU_REQUEST_M}m, memory: {c.MEMORY_REQUEST_MIB}Mi}}",
        f"          limits: {{cpu: {c.CPU_LIMIT_M}m, memory: {settings['limit']}Mi}}",
    ]
    if settings["readiness"]:
        lines += [
            "        readinessProbe:",
            "          httpGet: {path: /ready, port: 8080}",
            f"          periodSeconds: {seconds(c.PROBE_PERIOD_MS)}",
            f"          timeoutSeconds: {seconds(c.PROBE_TIMEOUT_MS)}",
            "          failureThreshold: 1",
        ]
    if settings["liveness"]:
        lines += [
            "        livenessProbe:",
            "          httpGet: {path: /healthz, port: 8080}",
            f"          periodSeconds: {seconds(c.LIVENESS_PERIOD_MS)}",
            f"          timeoutSeconds: {seconds(c.PROBE_TIMEOUT_MS)}",
            f"          failureThreshold: {c.LIVENESS_FAILURES}",
        ]
    if settings["prestop"]:
        lines += [
            "        lifecycle:",
            "          preStop:",
            f"            sleep: {{seconds: {seconds(c.PRESTOP_MS)}}}",
        ]
    if settings["drain"]:
        lines.append("        # The app finishes requests in flight on SIGTERM, then exits.")
    else:
        lines.append("        # The app exits on SIGTERM at once instead of finishing requests in flight.")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    preset = sys.argv[1] if len(sys.argv) > 1 else "graceful"
    sys.stdout.write(deployment(c.settings(c.PRESETS[preset])))
