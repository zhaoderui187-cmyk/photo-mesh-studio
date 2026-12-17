"""Browser acceptance check. Needs Playwright only when running this check."""
from argparse import ArgumentParser
from pathlib import Path
import subprocess
import sys
import tempfile
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from server import glb_mesh


def main():
    ap = ArgumentParser()
    ap.add_argument("--chromium", help="Optional path to an installed Chromium")
    ap.add_argument("--screenshot", type=Path, help="Optional workspace screenshot file")
    ap.add_argument("--glb", type=Path, help="Optional output of the browser-downloaded mesh")
    cfg = ap.parse_args()
    with subprocess.Popen([sys.executable, "-B", "server.py", "--port", "0"], cwd=ROOT, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, text=True) as server:
        try:
            url = server.stdout.readline().strip().split(" ", 1)[1]
            with sync_playwright() as p:
                for software in (False, True):
                    args = ["--disable-webgl"] if software else ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
                    options = {"executable_path": cfg.chromium} if cfg.chromium else {}
                    browser = p.chromium.launch(headless=True, args=args, **options)
                    verify(browser, software, url, cfg)
                    browser.close()
        finally:
            server.terminate()


def verify(browser, software, url, cfg):
    p = browser.new_page(viewport={"width": 390 if software else 1280, "height": 860}, accept_downloads=True)
    external, errors = [], []
    p.on("pageerror", lambda e: errors.append(str(e)))
    def check_route(route):
        if urlparse(route.request.url).scheme in {"blob", "data"} or route.request.url.startswith(url + "/"):
            route.continue_()
        else:
            external.append(route.request.url)
            route.abort()
    p.route("**/*", check_route)
    response = p.goto(url)
    assert response and response.ok
    p.locator("#status").get_by_text("已生成", exact=False).wait_for(timeout=20000)
    assert p.locator("#view-hint").inner_text() == ("CPU 预览 · 拖动旋转" if software else "拖动旋转 · 滚轮缩放")
    assert p.locator("#stats").inner_text().endswith("三角面")
    assert p.evaluate("document.documentElement.scrollWidth === innerWidth")
    viewport = p.locator("#view")
    initial = viewport.screenshot()
    assert len(initial) > 12000, "Blank preview"
    if software:
        p.locator("#view").press("ArrowLeft")
        assert viewport.screenshot() != initial
        assert not errors and not external, (errors, external)
        print("CPU Canvas mobile layout and keyboard rotation: verified")
        return
    box = viewport.bounding_box()
    x, y = box["x"] + box["width"]/2, box["y"] + box["height"]/2
    p.mouse.move(x, y)
    p.mouse.down()
    p.mouse.move(x+125, y+25, steps=8)
    p.mouse.up()
    assert viewport.screenshot() != initial
    p.locator("#reset").click()
    for i, title in enumerate(("聚合", "爆散", "环绕"), 1):
        b = p.get_by_role("button", name=title, exact=True)
        b.click()
        assert b.get_attribute("aria-pressed") == "true"
        assert p.locator("#replay").is_enabled()
        p.locator("#replay").click()
        p.wait_for_timeout(250 if i!=2 else 700)
        assert viewport.screenshot() != initial
    p.locator("#density").focus()
    p.keyboard.press("End")
    assert p.locator("#density-value").inner_text() == "6,000"
    p.get_by_role("button", name="关闭", exact=True).click()
    p.locator("#density").focus()
    p.keyboard.press("Home")
    p.locator("#mode").select_option("ai")
    assert p.locator("#generate").is_disabled()
    p.locator("#mode").select_option("relief")
    p.locator("#file").set_input_files({"name":"invalid.png","mimeType":"image/png","buffer":b"not an image"})
    p.get_by_text("仅支持 PNG、JPEG 和 WebP 图片。", exact=True).wait_for()
    p.locator("#file").set_input_files(ROOT/"web"/"sample.png")
    p.get_by_text("图片已就绪。点击生成模型。", exact=True).wait_for()
    p.locator("#depth").focus()
    p.keyboard.press("End")
    assert p.locator("#depth-value").inner_text() == "100%"
    p.locator("#generate").click()
    p.get_by_text("已生成，可以旋转查看或下载。", exact=True).wait_for()
    with p.expect_download() as download:
        p.locator("#export").click()
    assert download.value.suggested_filename == "sample-relief.glb"
    with tempfile.TemporaryDirectory() as tmp:
        dst=Path(tmp)/"check.glb"
        download.value.save_as(dst)
        data=dst.read_bytes()
        assert glb_mesh(data)
        if cfg.glb:
            cfg.glb.write_bytes(data)
    assert not errors and not external, (errors, external)
    if cfg.screenshot:
        p.locator("#sample").click()
        p.get_by_text("已生成，可以旋转查看或下载。", exact=True).wait_for()
        p.locator("#density").fill("2400")
        p.locator("#depth").fill("58")
        p.locator("#generate").click()
        p.get_by_text("已生成，可以旋转查看或下载。", exact=True).wait_for()
        p.screenshot(path=cfg.screenshot, full_page=True)
    print(f"WebGL 2 desktop: sample, drag-rotation, all particles, upload, invalid image, GLB ({len(data):,} bytes), no external requests")


if __name__ == "__main__":
    main()
