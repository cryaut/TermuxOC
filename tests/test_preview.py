import importlib.util
from io import BytesIO
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


spec = importlib.util.spec_from_file_location(
    "oc_preview", Path(__file__).resolve().parents[1] / "guest" / "preview.py"
)
preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preview)


class PreviewPaths(unittest.TestCase):
    def test_resolves_index_and_relative_assets(self):
        for url, expected in [
            ("/test-token/", ["index.html"]),
            ("/test-token/docs/", ["docs", "index.html"]),
            ("/test-token/assets/mi%20foto.png?v=2", ["assets", "mi foto.png"]),
        ]:
            with self.subTest(url=url):
                self.assertEqual(preview.preview_parts(url, "test-token"), expected)

    def test_rejects_paths_outside_the_public_url(self):
        for url in [
            "/",
            "/index.html",
            "/wrong-token/index.html",
            "/test-token/.git/config",
            "/test-token/%2eenv",
            "/test-token/%2e%2e/secreto.txt",
            "/test-token/css//main.css",
            "/test-token/a%5cb",
            "/test-token/a%00b",
            "http://127.0.0.1/test-token/index.html",
        ]:
            with self.subTest(url=url), self.assertRaises(ValueError):
                preview.preview_parts(url, "test-token")

    def test_http_handler_requires_the_local_host_and_session_link(self):
        handler = Mock(wfile=BytesIO(), server=SimpleNamespace(server_port=8000, token="test-token", root_fd=10))
        with patch.object(preview, "open_preview_file") as open_file:
            for host, path in [
                ("example.test:8000", "/test-token/"),
                ("127.0.0.1:8000", "/index.html"),
            ]:
                handler.headers = {"Host": host}
                handler.path = path
                preview.PreviewHandler.serve_file(handler, True)
                handler.send_error.assert_called_with(404)
            open_file.assert_not_called()

            handler.path = "/test-token/"
            open_file.return_value = BytesIO(b"<title>Demo</title>"), 19
            preview.PreviewHandler.serve_file(handler, True)
            open_file.assert_called_once_with(10, ["index.html"])
            handler.send_response.assert_called_once_with(200)
            handler.send_header.assert_any_call("Referrer-Policy", "no-referrer")
            self.assertEqual(handler.wfile.getvalue(), b"<title>Demo</title>")


@unittest.skipUnless(os.open in os.supports_dir_fd and hasattr(os, "O_NOFOLLOW"), "requiere POSIX")
class PreviewFiles(unittest.TestCase):
    def test_only_serves_regular_files_under_the_open_directory(self):
        with TemporaryDirectory() as directory:
            folder = Path(directory)
            web = folder / "web"
            web.mkdir()
            (web / "assets").mkdir()
            (web / "assets" / "main.css").write_bytes(b"body{}")
            (folder / "secreto.txt").write_bytes(b"private")
            (web / "enlace.txt").symlink_to(folder / "secreto.txt")
            (web / "atajo").symlink_to(folder, target_is_directory=True)
            os.mkfifo(web / "stream")
            root_fd = os.open(web, os.O_RDONLY | os.O_DIRECTORY)
            try:
                stream, length = preview.open_preview_file(root_fd, ["assets", "main.css"])
                with stream:
                    self.assertEqual(length, 6)
                    self.assertEqual(stream.read(), b"body{}")
                for parts in [["enlace.txt"], ["atajo", "secreto.txt"], ["assets"], ["stream"]]:
                    with self.subTest(parts=parts), self.assertRaises((OSError, ValueError)):
                        preview.open_preview_file(root_fd, parts)
            finally:
                os.close(root_fd)
