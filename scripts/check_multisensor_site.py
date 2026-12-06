#!/usr/bin/env python3
"""Check workspace links/JavaScript; optionally exercise real browser journeys.

python scripts/check_multisensor_site.py
python scripts/check_multisensor_site.py --browser /path/to/chrome
python scripts/check_multisensor_site.py --browser /path/to/chrome --base-url https://.../Mar-to-gis/
Browser mode requires Playwright and an installed browser. It checks both phone
and desktop layouts and scientific navigation/filter/inspection/export journeys.
"""
import argparse
from contextlib import contextmanager
from functools import partial
from html.parser import HTMLParser
import http.server
import json
from pathlib import Path
import subprocess
import tempfile
import threading
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
GIS = DIST / "Mar-to-gis"
PAGES = ["index.html", "fusion.html", "gale-fusion.html", "rover-sensors.html", "orbital.html", "archive.html", "coverage.html", "open-geology.html"]


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links, self.scripts = [], []
        self.script = None
        self.ids = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if "id" in a:
            self.ids.append(a["id"])
        for key in ("src", "href"):
            if a.get(key):
                self.links.append(a[key])
        if tag == "script" and not a.get("src") and a.get("type", "") in ("", "text/javascript", "module"):
            self.script = []

    def handle_data(self, data):
        if self.script is not None:
            self.script.append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self.script is not None:
            self.scripts.append("".join(self.script))
            self.script = None


def static_checks():
    scripts = 0
    with tempfile.TemporaryDirectory(prefix="mars-js-check-") as tmp:
        for name in PAGES:
            path = GIS / name
            parser = Page()
            parser.feed(path.read_text())
            assert len(parser.ids) == len(set(parser.ids)), f"Duplicate element ID: {name}"
            assert "navigation.js" in parser.links and "navigation.css" in parser.links or \
                "./navigation.js" in parser.links and "./navigation.css" in parser.links, f"Missing shared navigation: {name}"
            for link in parser.links:
                parsed = urlsplit(link)
                if parsed.scheme or parsed.netloc or not parsed.path:
                    continue
                target = (DIST / unquote(parsed.path).lstrip("/")) if parsed.path.startswith("/") else path.parent / unquote(parsed.path)
                assert target.resolve().is_relative_to(DIST.resolve()), f"Link escapes static site: {name}: {link}"
                assert target.exists(), f"Broken local link: {name}: {link}"
            for i, code in enumerate(parser.scripts):
                script = Path(tmp) / f"{name}-{i}.js"
                script.write_text(code)
                subprocess.run(["node", "--check", str(script)], check=True, capture_output=True, text=True)
                scripts += 1
        for script in GIS.glob("*.js"):
            subprocess.run(["node", "--check", str(script)], check=True, capture_output=True, text=True)
            scripts += 1
    print(f"Static workspace checks passed: {len(PAGES)} pages, {scripts} JavaScript sources, local links and unique IDs.", flush=True)


@contextmanager
def local_server():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *_):
            pass
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(DIST)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/Mar-to-gis/"
    finally:
        server.shutdown()
        server.server_close()


def browser_checks(executable, base, screenshot_dir=None):
    from playwright.sync_api import sync_playwright
    results = []
    if screenshot_dir:
        screenshot_dir = Path(screenshot_dir)
        screenshot_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p, tempfile.TemporaryDirectory(prefix="mars-download-check-") as tmp:
        browser = p.chromium.launch(executable_path=executable, headless=True, args=["--no-sandbox"])
        for label, width, height in (("desktop", 1440, 1000), ("phone", 390, 844)):
            context = browser.new_context(viewport={"width": width, "height": height}, accept_downloads=True)
            page = context.new_page()
            page.set_default_timeout(45000)
            errors, failed = [], []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("response", lambda r: failed.append(f"{r.status} {r.url}") if r.status >= 400 and r.url.startswith(base) else None)
            for name in PAGES:
                page.goto(base + ("" if name == "index.html" else name), wait_until="networkidle", timeout=90000)
                assert page.locator(".science-navigation a").count() == len(PAGES), f"Navigation missing on {name}"
                if name == "index.html":
                    page.wait_for_function("window.MarToGIS?.getSummary().records > 0")
                    assert page.locator("#error").is_hidden()
                    page.locator('[data-mission="chemcam"]').click()
                    page.wait_for_function("window.MarToGIS?.getSummary().mission === 'chemcam' && window.MarToGIS.getSummary().records > 30000 && document.getElementById('load-status').textContent.includes('science analyses')")
                    assert page.evaluate("MarToGIS.getSummary().records") > 30000
                    with page.expect_download() as download:
                        page.locator("#save-session").click()
                    path = Path(tmp) / "workspace.json"
                    download.value.save_as(path)
                    assert json.loads(path.read_text())["mission"] == "chemcam"
                elif name == "fusion.html":
                    page.locator("#mission").select_option("chemcam")
                    assert page.locator("#rows tr").count() == 4
                    page.locator("#rows button").first.click()
                    assert "Recorded sol refers to" in page.locator("#detail").inner_text()
                    page.locator("#search").fill("no-such-planetary-target")
                    assert page.locator("#rows tr").count() == 0
                    page.locator("#search").fill("")
                    with page.expect_download() as download:
                        page.locator("#export").click()
                    path = Path(tmp) / "evidence.json"
                    download.value.save_as(path)
                    assert len(json.loads(path.read_text())["records"]) == 4
                elif name == "gale-fusion.html":
                    page.locator("#kind").select_option("sam")
                    assert page.locator("#sol option").count() == 4
                    page.locator("#sol").select_option("279")
                    assert "sample collection" in page.locator("#detail").inner_text().lower().replace("-", " ")
                    with page.expect_download() as download:
                        page.locator("#export").click()
                    path = Path(tmp) / "gale.json"
                    download.value.save_as(path)
                    exported = json.loads(path.read_text())
                    assert "sample_collection" in json.dumps(exported)
                elif name == "rover-sensors.html":
                    page.wait_for_function("!document.getElementById('instrument').disabled")
                    for instrument in ("pixl", "dan", "mb"):
                        page.locator("#instrument").select_option(instrument)
                        page.wait_for_load_state("networkidle")
                        page.wait_for_function("!document.getElementById('observation').hidden && document.getElementById('provenance').textContent.startsWith(document.getElementById('product').value + '::') && document.querySelectorAll('#rows [data-record]').length > 0")
                        page.locator("#rows [data-record]").first.click()
                        assert page.locator("#details").is_visible()
                        assert page.locator("#detail-rows tr").count() > 3
                    with page.expect_download() as download:
                        page.locator("#export").click()
                    path = Path(tmp) / "rover.json"
                    download.value.save_as(path)
                    assert json.loads(path.read_text())["group"] == "mb"
                elif name == "orbital.html":
                    page.wait_for_function("!document.getElementById('layer').disabled")
                    assert page.locator("#layer option").count() >= 19
                    page.locator("#region").select_option("gale")
                    page.locator("#coordinate-form button").click()
                    page.locator("#compare").click()
                    page.wait_for_function("document.querySelectorAll('#comparison tr').length >= 19")
                    assert page.locator("#comparison tr").count() >= 19
                    page.locator("#footprints").check()
                    page.locator("#instrument").select_option("SHARAD")
                    assert "SHARAD" in page.locator("#catalog-note").inner_text() or page.locator("#products tr").count() > 0
                    with page.expect_download() as download:
                        page.locator("#export-point").click()
                    path = Path(tmp) / "orbital.json"
                    download.value.save_as(path)
                    assert json.loads(path.read_text())
                elif name == "archive.html":
                    page.locator("#filter").fill("CheMin")
                    assert page.locator("#rows tr").count() > 50
                    page.locator("#rows button").first.click()
                    page.wait_for_function("document.getElementById('preview').textContent.includes('MINERAL')")
                elif name == "open-geology.html":
                    page.locator("#unit-oxide").select_option("CaO")
                    assert page.locator("#units tr").count() > 1
                    page.locator("#instrument").select_option("supercam")
                    assert "paired measurements" in page.locator("#chem").inner_text()
                    page.locator("#target").select_option(index=1)
                    assert "nm" in page.locator("#band").inner_text()
                elif name == "coverage.html":
                    page.wait_for_function("!document.getElementById('download').disabled")
                    assert page.locator("#rows tr").count() >= 17
                    page.locator("#search").fill("Mössbauer")
                    assert page.locator("#rows tr").count() == 1
                    page.locator("#search").fill("")
                sizes = page.evaluate("({width:innerWidth,doc:document.documentElement.scrollWidth,body:document.body.scrollWidth})")
                assert max(sizes["doc"], sizes["body"]) <= width + 1, f"Horizontal page overflow {name}/{label}: {sizes}"
                assert not errors, f"Browser exception {name}/{label}: {errors}"
                assert not failed, f"Failed asset {name}/{label}: {failed}"
                if screenshot_dir:
                    page.screenshot(path=str(screenshot_dir / f"{name.removesuffix('.html')}-{label}.png"), full_page=False)
                results.append({"page": name, "viewport": label, "status": "passed"})
                print(f"Browser journey passed: {name} ({label})", flush=True)
            context.close()
        browser.close()
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser")
    parser.add_argument("--base-url")
    parser.add_argument("--screenshots")
    parser.add_argument("--report")
    args = parser.parse_args()
    static_checks()
    results = []
    if args.browser:
        if args.base_url:
            results = browser_checks(args.browser, args.base_url.rstrip("/") + "/", args.screenshots)
        else:
            with local_server() as base:
                results = browser_checks(args.browser, base, args.screenshots)
    if args.report:
        Path(args.report).write_text(json.dumps({"status": "passed", "static_pages": len(PAGES), "browser_journeys": results}, indent=2) + "\n")
