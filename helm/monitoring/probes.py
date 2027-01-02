"""Scrape-driven checks; no redirects, payload logging, or caller-provided targets."""
from base64 import b64encode
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from urllib.parse import urlencode

GATEWAY = os.environ["NODE_IP"] + ":31000"
SERVICES = {"frontend": 3000, "backend": 3000, "db": 8080, "tts": 5001, "test-console": 3002}


def get(host, path, headers=None):
    connection = HTTPConnection(host, timeout=3)
    try:
        connection.request("GET", path, headers=headers or {})
        response = connection.getresponse()
        if response.status != 200:
            raise ValueError("unexpected status")
        return response.getheader("Content-Type", ""), response.read(1024 * 1024)
    finally:
        connection.close()


def page(path, script):
    mime, body = get(GATEWAY, path)
    return "text/html" in mime and script.encode() in body


def asset(path):
    mime, body = get(GATEWAY, path)
    return "javascript" in mime and bool(body.strip())


def socket():
    _, body = get(GATEWAY, "/socket.io/?EIO=4&transport=polling")
    return body.startswith(b"0") and bool(json.loads(body[1:]).get("sid"))


def query(uid, expression):
    # Only send the Grafana credential to loopback.
    password = os.environ["LOCAL_AUTH"].encode()
    auth = b64encode(b"admin:" + password).decode()
    endpoint = "api/v1/query" if uid == "prom" else "loki/api/v1/query"
    path = f"/api/datasources/proxy/uid/{uid}/{endpoint}?" + urlencode({"query": expression})
    _, body = get("127.0.0.1:3000", path, {"Authorization": "Basic " + auth})
    result = json.loads(body)
    if result["status"] != "success":
        raise ValueError("datasource failed")
    return result["data"]["result"]


def checks():
    yield "loto_backend_ready", lambda: bool(get("backend.loto:3000", "/ready"))
    for service, port in SERVICES.items():
        if service == "db":
            probe = lambda: any(float(row["value"][1]) == 1
                                for row in query("prom", 'up{job="loto",service="db"}'))
        else:
            probe = lambda host=f"{service}.loto:{port}": bool(get(host, "/health"))
        yield f'loto_health_success{{namespace="loto",service="{service}"}}', probe
    for name, path, script in [("Admin", "/", "/js/host.js"), ("Player", "/play.html", "/js/player.js"),
                               ("TV", "/tv.html", "/js/tv.js")]:
        yield f'loto_operator_success{{check="{name}"}}', lambda p=path, s=script: page(p, s)
        yield f'loto_operator_success{{check="{name} JS"}}', lambda s=script: asset(s)
    yield 'loto_operator_success{check="Socket.IO JS"}', lambda: asset("/socket.io/socket.io.js")
    yield 'loto_operator_success{check="Engine.IO handshake"}', socket
    yield 'loto_datasource_success{datasource="Prometheus"}', lambda: bool(query("prom", "vector(1)"))
    heartbeat = 'sum(count_over_time({namespace="monitoring",service="probes"} |= "loto-heartbeat" [3m]))'
    yield 'loto_datasource_success{datasource="Loki"}', lambda: query("loki", heartbeat) is not None
    yield "loto_log_heartbeat", lambda: any(float(r["value"][1]) > 0 for r in query("loki", heartbeat))


def run(check):
    metric, probe = check
    try:
        ok = probe()
    except (OSError, HTTPException, ValueError, KeyError, AttributeError, TypeError):
        ok = False
    return f"{metric} {int(ok)}\n"


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/metrics":
            return self.send_error(404)
        print("info loto-heartbeat")
        with ThreadPoolExecutor(max_workers=10) as pool:
            body = "".join(pool.map(run, checks())).encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; version=0.0.4")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    HTTPServer(("", 9199), Handler).serve_forever()
