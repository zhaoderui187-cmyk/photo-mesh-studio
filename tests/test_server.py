import os
from pathlib import Path
import struct
import subprocess
import sys
import unittest
import urllib.error
import urllib.request

from server import valid_png_header, glb_mesh

ROOT = Path(__file__).resolve().parents[1]


class FormatTests(unittest.TestCase):
    def test_png(self):
        sample = (ROOT / "web" / "sample.png").read_bytes()
        self.assertTrue(valid_png_header(sample))
        self.assertFalse(valid_png_header(sample[:24]))
        self.assertFalse(valid_png_header(sample[:16] + struct.pack(">I", 1000) + sample[20:]))
        self.assertFalse(valid_png_header(b"other format"))
        self.assertFalse(glb_mesh(sample))


class ServerSmokeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = subprocess.Popen([sys.executable, "-B", "server.py", "--port", "0"],
                                      cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                      env=dict(os.environ, PYTHONUTF8="1"), text=True)
        cls.url = cls.server.stdout.readline().strip().split(" ", 1)[1]
        cls.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    @classmethod
    def tearDownClass(cls):
        cls.server.terminate()
        cls.server.wait(timeout=5)
        cls.server.stdout.close()

    def request(self, suffix, data=None, headers=None):
        try:
            with self.opener.open(urllib.request.Request(self.url + suffix, data=data, headers=headers or {}), timeout=3) as r:
                return r.status, r.headers, r.read()
        except urllib.error.HTTPError as r:
            with r:
                return r.code, r.headers, r.read()

    def test_entry_point(self):
        status, headers, body = self.request("/")
        self.assertEqual(status, 200)
        self.assertIn("单图 3D 实验室", body.decode())
        self.assertIn("connect-src 'self'", headers["Content-Security-Policy"])
        self.assertEqual(self.request("/sample.png")[0], 200)
        self.assertEqual(self.request("/mesh.mjs")[0], 200)

    def test_default_does_not_enable_ai(self):
        self.assertIn(b'"enabled": false', self.request("/api/status")[2])
        legitimate = {"Origin": self.url, "X-Formfield": "1", "Content-Type": "image/png"}
        image = (ROOT / "web" / "sample.png").read_bytes()
        self.assertEqual(self.request("/api/generate", image, legitimate)[0], 503)
        self.assertEqual(self.request("/api/generate", image)[0], 403)

    def test_resource_allowlist(self):
        self.assertEqual(self.request("/server.py")[0], 404)
        self.assertEqual(self.request("/.git/config")[0], 404)


if __name__ == "__main__":
    unittest.main()
