"""Temporary local preview of the web output selected by oc-termux serve."""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import mimetypes
import os
import secrets
import shutil
import stat
from urllib.parse import unquote, urlsplit


def preview_parts(request, token):
    parsed = urlsplit(request)
    if parsed.scheme or parsed.netloc or parsed.fragment:
        raise ValueError("ruta no válida")
    path = unquote(parsed.path, encoding="utf-8", errors="strict")
    prefix = f"/{token}/"
    if not path.startswith(prefix):
        raise ValueError("enlace no válido")
    relative = path[len(prefix):]
    if not relative or relative.endswith("/"):
        relative += "index.html"
    parts = relative.split("/")
    for part in parts:
        if not part or part.startswith(".") or "\\" in part or ":" in part:
            raise ValueError("componente no válido")
        if any(ord(char) < 32 or ord(char) == 127 for char in part):
            raise ValueError("componente no válido")
    return parts


def open_preview_file(root_fd, parts):
    directory = os.dup(root_fd)
    try:
        for part in parts[:-1]:
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
            os.close(directory)
            directory = child
        fd = os.open(parts[-1], os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW, dir_fd=directory)
        try:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode):
                raise ValueError("se requiere un archivo regular")
            return os.fdopen(fd, "rb"), info.st_size
        except BaseException:
            os.close(fd)
            raise
    finally:
        os.close(directory)


class PreviewHandler(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(10)
        super().setup()

    def log_message(self, _format, *_args):
        pass

    def do_GET(self):
        self.serve_file(True)

    def do_HEAD(self):
        self.serve_file(False)

    def serve_file(self, include_body):
        if self.headers.get("Host") != f"127.0.0.1:{self.server.server_port}":
            self.send_error(404)
            return
        try:
            parts = preview_parts(self.path, self.server.token)
            stream, length = open_preview_file(self.server.root_fd, parts)
        except (OSError, ValueError):
            self.send_error(404)
            return
        with stream:
            self.send_response(200)
            self.send_header("Content-Type", mimetypes.guess_type(parts[-1])[0] or "application/octet-stream")
            self.send_header("Content-Length", str(length))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'none'")
            self.end_headers()
            if include_body:
                shutil.copyfileobj(stream, self.wfile)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("port", type=int)
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535:
        parser.error("el puerto debe estar entre 1024 y 65535")

    try:
        root_fd = os.open("/workspace", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            index, _ = open_preview_file(root_fd, ["index.html"])
            index.close()
            with ThreadingHTTPServer(("127.0.0.1", args.port), PreviewHandler) as server:
                server.root_fd = root_fd
                server.token = secrets.token_urlsafe(24)
                print(f"Abre http://127.0.0.1:{args.port}/{server.token}/ · Ctrl+C para parar.", flush=True)
                try:
                    server.serve_forever()
                except KeyboardInterrupt:
                    pass
        finally:
            os.close(root_fd)
    except (OSError, ValueError) as error:
        parser.exit(1, f"No se pudo abrir la vista previa ({error}).\n")


if __name__ == "__main__":
    main()
