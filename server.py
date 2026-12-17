"""Local-only HTTP entry point for Formfield; default mode uses only stdlib."""
import argparse
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/app.mjs": ("app.mjs", "text/javascript; charset=utf-8"),
    "/viewer.mjs": ("viewer.mjs", "text/javascript; charset=utf-8"),
    "/mesh.mjs": ("mesh.mjs", "text/javascript; charset=utf-8"),
    "/glb.mjs": ("glb.mjs", "text/javascript; charset=utf-8"),
    "/sample.png": ("sample.png", "image/png"),
}
MAX_PNG = 4 * 1024 * 1024
MAX_GLB = 64 * 1024 * 1024


def valid_png_header(data):
    if len(data) < 45 or data[:16] != b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR":
        return False
    w, h = struct.unpack_from(">II", data, 16)
    return 1 <= w <= 640 and 1 <= h <= 640


def glb_mesh(data):
    if not 32 <= len(data) <= MAX_GLB:
        return False
    magic, ver, total, jlen, jtype = struct.unpack_from("<4sIII4s", data)
    if magic != b"glTF" or ver != 2 or total != len(data) or jtype != b"JSON" or jlen % 4 or not 4 <= jlen <= min(2**21, len(data)-28):
        return False
    blen, btype = struct.unpack_from("<I4s", data, 20 + jlen)
    if blen <= 0 or 28 + jlen + blen != len(data) or btype != b"BIN\0":
        return False
    try:
        doc = json.loads(data[20:20+jlen])
        mesh, = doc["meshes"]
        prim, = mesh["primitives"]
        buff, = doc["buffers"]
        p = doc["accessors"][prim["attributes"]["POSITION"]]
        f = doc["accessors"][prim["indices"]]
        return (doc["asset"]["version"] == "2.0" and "uri" not in buff
                and 0 < buff["byteLength"] <= blen and prim.get("mode", 4) == 4
                and p["type"] == "VEC3" and p["componentType"] == 5126
                and 3 <= p["count"] <= 1000000 and f["type"] == "SCALAR"
                and f["componentType"] in {5121, 5123, 5125}
                and 3 <= f["count"] <= 6000000 and f["count"] % 3 == 0)
    except (TypeError, KeyError, ValueError, IndexError, UnicodeError, RecursionError):
        return False


class LocalHandler(BaseHTTPRequestHandler):
    server_version = "Formfield/1.0"

    def reply(self, status, body, mime="application/json; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
        self.end_headers()
        try:
            if self.command != "HEAD":
                self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass

    def json(self, code, value):
        self.reply(code, json.dumps(value, ensure_ascii=False).encode())

    def host_ok(self):
        return len(self.headers.get_all("Host", [])) == 1 and self.headers.get("Host") in self.server.allowed_hosts

    def do_GET(self):
        if not self.host_ok():
            self.json(403, {"error": "仅允许回环地址。"})
            return
        if self.path == "/api/status":
            cfg = self.server.cfg
            self.json(200, {"enabled": bool(cfg.triposr), "device": cfg.device if cfg.triposr else None})
        elif self.path in STATIC:
            file, mime = STATIC[self.path]
            try:
                self.reply(200, (WEB / file).read_bytes(), mime)
            except FileNotFoundError:
                self.json(404, {"error": "项目资源缺失。"})
        else:
            self.json(404, {"error": "未找到。"})
    do_HEAD = do_GET

    def do_POST(self):
        host = self.headers.get("Host", "")
        orig = self.headers.get("Origin")
        if (not self.host_ok() or orig != f"http://{host}" or self.headers.get("X-Formfield") != "1"
                or self.headers.get("Sec-Fetch-Site") not in {None, "same-origin"}):
            self.json(403, {"error": "仅允许本页面发起生成。"})
            return
        if self.path != "/api/generate":
            self.json(404, {"error": "未找到。"})
            return
        cfg = self.server.cfg
        if not cfg.triposr:
            self.json(503, {"error": "未启动本地 TripoSR。请先按 README 配置。"})
            return
        if (self.headers.get_content_type() != "image/png" or "Transfer-Encoding" in self.headers
                or self.headers.get("Content-Encoding") not in {None, "identity"}):
            self.json(415, {"error": "只接受浏览器生成的 PNG。"})
            return
        cl = self.headers.get_all("Content-Length", [])
        if len(cl) != 1 or not re.fullmatch(r"[0-9]{1,10}", cl[0]):
            self.json(411, {"error": "请求缺少有效的图片长度。"})
            return
        size = int(cl[0])
        if not 45 <= size <= MAX_PNG:
            self.json(413, {"error": "请求图片太小或超过 4 MiB。"})
            return
        if not self.server.job.acquire(blocking=False):
            self.json(409, {"error": "本机正在生成另一份模型，请稍后再试。"})
            return
        try:
            self.connection.settimeout(15)
            data = self.rfile.read(size)
            if len(data) != size or not valid_png_header(data):
                self.json(422, {"error": "不是有效的 640 像素以内 PNG。"})
                return
            with tempfile.TemporaryDirectory(prefix="formfield-") as work:
                src, dst = Path(work) / "input.png", Path(work) / "output.glb"
                src.write_bytes(data)
                cmd = [sys.executable, "-I", str(ROOT / "triposr_infer.py"), "--repo", str(cfg.triposr),
                       "--weights", str(cfg.weights), "--device", cfg.device, "--resolution", str(cfg.resolution),
                       str(src), str(dst)]
                env = {k: v for k, v in os.environ.items() if not any(t in k.lower() for t in ("proxy", "token", "credential", "api_key"))}
                env.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                           HF_HUB_DISABLE_IMPLICIT_TOKEN="1", HF_HUB_CACHE=str(cfg.cache))
                job = subprocess.run(cmd, cwd=work, env=env, stdin=subprocess.DEVNULL,
                                     stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=cfg.timeout,
                                     check=False)
                if job.returncode:
                    print(job.stderr[-4000:].decode("utf-8", "replace"), file=sys.stderr)
                    self.json(422 if job.returncode == 2 else 500,
                              {"error": ("PNG 无法解码或没有主体。" if job.returncode == 2
                                         else "TripoSR 生成失败，详情见本机终端。")})
                    return
                if not dst.is_file() or dst.stat().st_size > MAX_GLB:
                    self.json(502, {"error": "AI 输出缺失或超过 64 MiB。"})
                    return
                output = dst.read_bytes()
                if not glb_mesh(output):
                    self.json(502, {"error": "AI 未返回有效的 GLB 三角网格。"})
                    return
                self.reply(200, output, "model/gltf-binary")
        except subprocess.TimeoutExpired:
            self.json(504, {"error": "模型生成超时。可降低 --resolution 或延长 --timeout。"})
        except TimeoutError:
            self.json(408, {"error": "读取图片超时。"})
        except OSError as error:
            print(str(error), file=sys.stderr)
            self.json(500, {"error": "本机执行失败，请查看终端。"})
        finally:
            self.server.job.release()


def main():
    ap = argparse.ArgumentParser(description="Formfield：单图 3D 与粒子预览")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--triposr", type=Path, help="官方 TripoSR checkout 的路径")
    ap.add_argument("--weights", type=Path, help="TripoSR 本地 config.yaml 与 model.ckpt 目录")
    ap.add_argument("--cache", type=Path, help="包含 DINO config.json 的 Hugging Face hub 缓存")
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--resolution", type=int, choices=(64, 96, 128, 192, 256), default=128)
    ap.add_argument("--timeout", type=int, default=900)
    cfg = ap.parse_args()
    if not 0 <= cfg.port <= 65535 or not 1 <= cfg.timeout <= 3600 or not re.fullmatch(r"cpu|cuda:[0-9]+", cfg.device):
        ap.error("检查端口、超时和设备参数（cpu 或 cuda:0 等）。")
    if cfg.triposr:
        if not cfg.weights or not cfg.cache:
            ap.error("启用 TripoSR 需同时指定 --weights 和 --cache。")
        for k in ("triposr", "weights", "cache"):
            setattr(cfg, k, getattr(cfg, k).expanduser().resolve())
        if not (cfg.triposr / "tsr" / "system.py").is_file():
            ap.error("--triposr 未指向有效的上游仓库。")
        if not all((cfg.weights / x).is_file() for x in ("config.yaml", "model.ckpt")):
            ap.error("--weights 缺 config.yaml 或 model.ckpt。")
        if not any((cfg.cache / "models--facebook--dino-vitb16").glob("snapshots/*/config.json")):
            ap.error("--cache 缺 DINO config.json，请先执行下载步骤。")
    try:
        http = ThreadingHTTPServer(("127.0.0.1", cfg.port), LocalHandler)
    except OSError as error:
        ap.error(f"本地端口没能打开，可换 --port：{error}")
    port = http.server_address[1]
    http.allowed_hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
    http.cfg = cfg
    http.job = threading.Lock()
    print(f"Formfield: http://127.0.0.1:{port}", flush=True)
    try:
        with http:
            http.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
