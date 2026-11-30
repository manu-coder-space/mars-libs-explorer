#!/usr/bin/env python3
"""Rebuild small, provenance-preserving APXS/CheMin archive snapshots.
No spatial joins or mineral identifications are inferred here.
"""
from concurrent.futures import ThreadPoolExecutor
import csv
import hashlib
from html.parser import HTMLParser
import io
import json
from pathlib import Path
import re
import sys
import tempfile
from urllib.parse import urljoin, urlparse
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "dist" / "Mar-to-gis" / "archive-data"
HOST = "pds-geosciences.wustl.edu"
BASE = "https://" + HOST
APXS = [
    ("/msl/urn-nasa-pds-msl_apxs_supplement_sols_0_3076/data/", "ds01_2021je007171r.csv", "Curiosity", "APXS targets, sols 0–3076"),
    ("/msl/urn-nasa-pds-msl_apxs_supplement_sols_3054_3712/data/", "ds01_2024.csv", "Curiosity", "APXS targets, sols 3054–3712"),
    ("/mer/mer1_mer2-m-apxs-5-oxide-sci-v1/merap_2xxx/data/", "apxs_oxides_mer1.csv", "MER1 / Opportunity", "APXS oxide abundance"),
    ("/mer/mer1_mer2-m-apxs-5-oxide-sci-v1/merap_2xxx/data/", "apxs_oxides_mer2.csv", "MER2 / Spirit", "APXS oxide abundance"),
]
CHEMIN = BASE + "/msl/msl-m-chemin-4-rdr-v1/mslcmn_1xxx/data/rdr5/"
MAX_BYTES = 2_000_000
MAX_CHEMIN_PRODUCTS = 200

def fetch(url):
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.hostname != HOST:
        raise ValueError("Unexpected archive host: " + url)
    with urlopen(Request(url, headers={"User-Agent": "Mar-to-gis archive snapshot/1.0"}), timeout=15) as response:
        if urlparse(response.geturl()).hostname != HOST:
            raise ValueError("Unexpected archive redirect")
        raw = response.read(MAX_BYTES + 1)
    if not raw or len(raw) > MAX_BYTES:
        raise ValueError("Empty or oversized product: " + url)
    return raw

class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hrefs = []
    def handle_starttag(self, tag, attrs):
        if tag == "a":
            href = dict(attrs).get("href")
            if href:
                self.hrefs.append(href)

def discover_chemin(html):
    parser = Links()
    parser.feed(html)
    names = sorted({urlparse(h).path.rsplit("/", 1)[-1] for h in parser.hrefs
                    if re.fullmatch(r"cm[a-z0-9_]*min[a-z0-9_]*\.csv",
                                    urlparse(h).path.rsplit("/", 1)[-1], re.I)})
    if not names or len(names) > MAX_CHEMIN_PRODUCTS:
        raise ValueError("Unexpected CheMin mineral product count: " + str(len(names)))
    return [(CHEMIN, name, "Curiosity", "CheMin mineral abundance") for name in names]

def record(spec):
    directory, filename, mission, title = spec
    directory = urljoin(BASE, directory)
    url = urljoin(directory, filename)
    label_url = url[:-4] + ".xml"
    data, label = fetch(url), fetch(label_url)
    root = ET.fromstring(label)
    if not root.tag.rsplit("}", 1)[-1].startswith("Product_"):
        raise ValueError("Unexpected PDS label: " + label_url)
    declared_names = {element.text.strip() for element in root.iter()
                      if element.tag.rsplit("}", 1)[-1] == "file_name" and element.text}
    if filename.lower() not in {n.lower() for n in declared_names}:
        raise ValueError("PDS label does not identify the downloaded CSV: " + filename)
    text = data.decode("utf-8-sig", errors="strict")
    if text.lstrip().startswith("<"):
        raise ValueError("HTML instead of CSV: " + url)
    rows = [row for row in csv.reader(io.StringIO(text), strict=True) if any(v.strip() for v in row)]
    if not rows or max(map(len, rows)) < 2:
        raise ValueError("Not a nonempty table: " + url)
    item = dict(file=filename, label=filename[:-4]+".xml", mission=mission, title=title,
                source=url, label_source=label_url, bytes=len(data), label_bytes=len(label),
                sha256=hashlib.sha256(data).hexdigest(), label_sha256=hashlib.sha256(label).hexdigest(),
                nonempty_csv_records=len(rows))
    return item, data, label

def rebuild(group, specs):
    destination = OUT / group
    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(record, specs))
    manifest = dict(schema=1, group=group, count=len(results),
                    note="Original CSV records, including any headers. Products and rows are not unique samples. Read the PDS labels; no coordinates or units inferred.",
                    products=[r[0] for r in results])
    if len({r[0]["file"] for r in results}) != len(results):
        raise ValueError("Duplicate product filenames")
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT) as temporary:
        stage = Path(temporary)
        for item, data, label in results:
            (stage / item["file"]).write_bytes(data)
            (stage / item["label"]).write_bytes(label)
        (stage / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False)+"\n", encoding="utf-8")
        destination.mkdir(exist_ok=True)
        for item, _, _ in results:
            for key in ("file", "label"):
                (stage / item[key]).replace(destination / item[key])
        (stage / "manifest.json").replace(destination / "manifest.json")
    print(group, "validated products:", len(results), flush=True)

def verify():
    for group in ("apxs", "chemin"):
        directory = OUT / group
        manifest = directory / "manifest.json"
        if not manifest.exists():
            continue
        meta = json.loads(manifest.read_text(encoding="utf-8"))
        assert meta["count"] == len(meta["products"]) > 0
        for p in meta["products"]:
            for key, checksum, size in (("file", "sha256", "bytes"), ("label", "label_sha256", "label_bytes")):
                assert Path(p[key]).name == p[key]
                raw = (directory / p[key]).read_bytes()
                assert len(raw) == p[size]
                assert hashlib.sha256(raw).hexdigest() == p[checksum]

def main():
    if "--verify" in sys.argv:
        verify()
        return
    if "--self-test" in sys.argv:
        assert discover_chemin('<a href="cma_123min0001p1.csv">CSV</a>')[0][1] == "cma_123min0001p1.csv"
        return
    errors = []
    for group in ("apxs", "chemin"):
        try:
            specs = APXS if group == "apxs" else discover_chemin(fetch(CHEMIN).decode("utf-8"))
            rebuild(group, specs)
        except Exception as exc:
            errors.append(group + ": " + str(exc))
            print("Retaining previous snapshot; " + errors[-1], file=sys.stderr)
    verify()
    if errors:
        print("Incomplete archive check: " + "; ".join(errors), file=sys.stderr)
        sys.exit(1)

if __name__ == "__main__":
    main()
