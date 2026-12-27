"""Loopback-only Studio server and read-only ledger verification endpoint."""

from __future__ import annotations

import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from civilian.maintenance_ledger.ledger import (
    LedgerError, _invalid_constant, _reject_duplicate_keys, report,
)

WEB = Path(__file__).resolve().parent / "web"
FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    "/app.mjs": ("app.mjs", "text/javascript; charset=utf-8"),
    "/engines.mjs": ("engines.mjs", "text/javascript; charset=utf-8"),
    "/archive.mjs": ("archive.mjs", "text/javascript; charset=utf-8"),
    "/manifest.mjs": ("manifest.mjs", "text/javascript; charset=utf-8"),
    "/ledger.mjs": ("ledger.mjs", "text/javascript; charset=utf-8"),
    "/strict_json.mjs": ("strict_json.mjs", "text/javascript; charset=utf-8"),
}
MAX_LEDGER_UPLOAD = 4 * 1024 * 1024
POLICY = (
    "default-src 'none'; script-src 'self'; style-src 'self'; "
    "connect-src 'self'; img-src 'self' blob:; base-uri 'none'; "
    "frame-ancestors 'none'; form-action 'none'; object-src 'none'"
)


class StudioHandler(BaseHTTPRequestHandler):
    server_version = "NeuroSwarmStudio/0.3"
    sys_version = ""

    def _send(self, status, body, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Content-Security-Policy", POLICY)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status, data):
        self._send(status, json.dumps(data, ensure_ascii=False).encode("utf-8"),
                   "application/json; charset=utf-8")

    def _allowed_origin(self):
        # Reject alternate hostnames/DNS-rebinding and third-party Origin headers.
        port = self.server.server_address[1]
        allowed = {f"127.0.0.1:{port}", f"localhost:{port}"}
        host = self.headers.get("Host")
        origin = self.headers.get("Origin")
        return host in allowed and (origin is None or origin == f"http://{host}")

    def do_GET(self):
        if not self._allowed_origin():
            return self._json(403, {"error": "Local Studio requests only."})
        if self.path == "/api/status":
            return self._json(200, {"name": "NeuroSwarm Studio", "mode": "LOCAL",
                                    "aircraft_connected": False, "external_chain_connected": False})
        entry = FILES.get(self.path)
        if entry is None:
            return self._json(404, {"error": "Not found."})
        filename, mime = entry
        try:
            return self._send(200, (WEB / filename).read_bytes(), mime)
        except OSError:
            return self._json(500, {"error": "Studio asset unavailable."})

    def do_POST(self):
        if not self._allowed_origin():
            return self._json(403, {"error": "Local Studio requests only."})
        if self.path != "/api/ledger/report":
            return self._json(404, {"error": "Not found."})
        if self.headers.get("Transfer-Encoding") is not None:
            return self._json(400, {"error": "Transfer encoding is not supported."})
        if self.headers.get_content_type() != "application/json":
            return self._json(415, {"error": "Expected application/json."})
        if len(self.headers.get_all("Content-Length") or []) != 1:
            return self._json(400, {"error": "Expected exactly one Content-Length."})
        try:
            n = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self._json(400, {"error": "Invalid request length."})
        if n <= 0 or n > 2 * MAX_LEDGER_UPLOAD + 1024:
            return self._json(413, {"error": "Request exceeds allowed size."})
        try:
            raw = self.rfile.read(n)
            if len(raw) != n:
                raise LedgerError("Incomplete request")
            # Receive ledger as its original JSON text so duplicate keys cannot
            # be silently discarded by browser JSON.parse.
            req = json.loads(raw.decode("utf-8"), object_pairs_hook=_reject_duplicate_keys,
                             parse_constant=_invalid_constant)
            if not isinstance(req, dict) or set(req) != {"ledger_text", "expected_head"}:
                raise LedgerError("Expected ledger_text and expected_head")
            if not isinstance(req["ledger_text"], str):
                raise LedgerError("ledger_text must be a JSON string")
            if len(req["ledger_text"].encode("utf-8")) > MAX_LEDGER_UPLOAD:
                raise LedgerError("Ledger exceeds 4 MiB upload limit")
            ledger = json.loads(req["ledger_text"], object_pairs_hook=_reject_duplicate_keys,
                                parse_constant=_invalid_constant)
            result = report(ledger, expected_head=req["expected_head"])
            return self._json(200, result)
        except (LedgerError, ValueError, UnicodeError, RecursionError, TypeError) as exc:
            return self._json(422, {"error": str(exc)[:200]})
        except OSError:
            return self._json(400, {"error": "Request interrupted."})

    def log_message(self, *_args):
        # Do not retain filenames, imported records, or request data.
        pass


class StudioServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def get_request(self):
        sock, address = super().get_request()
        sock.settimeout(10)
        return sock, address


def main(argv=None):
    parser = argparse.ArgumentParser(description="Run NeuroSwarm Studio locally")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args(argv)
    if not 1 <= args.port <= 65535:
        parser.error("port must be between 1 and 65535")
    with StudioServer(("127.0.0.1", args.port), StudioHandler) as server:
        print(f"NeuroSwarm Studio → http://127.0.0.1:{args.port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

