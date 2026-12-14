"""Serve one Task Flow snapshot read-only, on loopback only (Python 3.9+)."""

import argparse
import hashlib
import json
import socketserver
import stat
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

LIMIT = 2 * 1024 * 1024
INDEX = Path(__file__).with_name("index.html")


def snapshot(path):
    # Not a directory server. Never serve arbitrary files, links or raw errors.
    if not stat.S_ISREG(path.lstat().st_mode):
        raise ValueError("Expected a regular file")
    with path.open("rb") as source:
        blob = source.read(LIMIT + 1)
    if len(blob) > LIMIT:
        raise ValueError("Snapshot exceeds 2 MiB")
    obj = json.loads(blob.decode("utf-8-sig"))
    if (not isinstance(obj, dict) or type(obj.get("version")) is not int
            or obj["version"] != 1 or not isinstance(obj.get("tasks"), list)
            or set(obj) - {"version", "tasks", "sample"}):
        raise ValueError("Expected a Task Flow v1 snapshot")
    # Full schema validation happens in the UI, before replacing the last good view.
    return blob


class LoopbackHTTPServer(ThreadingHTTPServer):
    def server_bind(self):
        # The URL uses a numeric loopback address. HTTPServer's reverse DNS
        # lookup can block startup on machines with a slow or offline resolver.
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]


def serve(path, port):
    page = INDEX.read_bytes().replace(b'data-watch="false"', b'data-watch="true"', 1)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, code, body=b"", kind="text/plain", tag=None):
            self.send_response(code)
            self.send_header("Content-Type", kind + "; charset=utf-8")
            if code != 304:
                self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.send_header("Referrer-Policy", "no-referrer")
            if tag:
                self.send_header("ETag", tag)
            self.end_headers()
            if body:
                self.wfile.write(body)

        def do_GET(self):
            host = "127.0.0.1:" + str(self.server.server_port)
            if (self.headers.get("Host") != host
                    or self.headers.get("Origin") not in (None, "http://" + host)
                    or self.headers.get("Sec-Fetch-Site") not in (None, "none", "same-origin")):
                return self.reply(403)
            if self.path == "/":
                return self.reply(200, page, "text/html")
            if self.path != "/snapshot" or self.headers.get("X-Task-Flow") != "1":
                return self.reply(404)
            try:
                data = snapshot(path)
            except (OSError, ValueError, RecursionError):
                return self.reply(422)
            tag = '"' + hashlib.sha256(data).hexdigest() + '"'
            if tag == self.headers.get("If-None-Match"):
                return self.reply(304, tag=tag)
            return self.reply(200, data, "application/json", tag)

    return LoopbackHTTPServer(("127.0.0.1", port), Handler)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path, help="Task Flow v1 JSON file, outside the repository")
    parser.add_argument("--port", type=int, default=0, help="0 selects a free port")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("port must be 0..65535")
    source = args.file.expanduser().absolute()
    if source.suffix.lower() != ".json":
        parser.error("choose a .json file")
    try:
        snapshot(source)
    except (OSError, ValueError, RecursionError):
        parser.error("cannot read a regular Task Flow v1 JSON file (UTF-8, <=2 MiB)")
    with serve(source, args.port) as server:
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
