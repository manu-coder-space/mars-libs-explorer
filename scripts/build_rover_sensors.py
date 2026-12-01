#!/usr/bin/env python3
"""Pinned, label-driven PIXL/DAN/MER MB snapshots for Mar-to-gis.

Default: rebuild JSON from pinned local products without network access.
--refresh: discover and download the published collections, validate every product,
then replace the manifest. --restore: fetch only the exact bytes pinned by an
existing manifest. --verify: check bytes and exact derived JSON equality.
No abundance inversion, mineral conversion, rescaling, or positional join is made.
"""
from concurrent.futures import ThreadPoolExecutor, as_completed
import argparse
import csv
import hashlib
import io
import json
import math
from pathlib import Path
import re
import shutil
import struct
import sys
import tempfile
import time
from urllib.parse import urlparse
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "dist" / "Mar-to-gis"
OUT = WEB / "archive-data" / "additional"
CACHE = ROOT / ".cache" / "rover-sensors"
HOST = "pds-geosciences.wustl.edu"
BASE = "https://" + HOST
PIXL = BASE + "/m2020/urn-nasa-pds-mars2020_pixl/data_oxides_pmc/"
DAN = BASE + "/msl/msl-m-dan-3_4-rdr-v1/msldan_1xxx/data/"
MB = BASE + "/mer/mer1_mer2-m-mb-5-fe-abundance-v1/mermb_2xxx/data/"
PDS = "{http://pds.nasa.gov/pds4/pds/v1}"
MAX_BYTES = 12_000_000
GROUPS = {
    "pixl": {
        "title": "Perseverance · PIXL combined-detector point compositions",
        "instrument": "PIXL", "mission": "Perseverance", "source": PIXL,
        "basis": "Published oxide and selected element concentrations in weight percent, with reported absolute errors. Combined-detector RQC products only; separate detector RQA/RQB products are available at PDS. Each row is a PIXL motion-counter point within one scan, not a separate rock sample. Values are unchanged and not renormalized. Point locations are not geodetic coordinates.",
        "zero_note": "A numerical zero is preserved as reported; it is not converted to an elemental absence statement. Inspect the product description and error fields.",
    },
    "dan": {
        "title": "Curiosity · DAN active and passive averaged neutron counts",
        "instrument": "DAN", "mission": "Curiosity", "source": DAN,
        "basis": "Published science-derived active (RAA) and passive (RAP) neutron count tables. Counts, backgrounds, errors, normalizations, time bins and source start/end coordinates are retained independently. These products do not supply hydrogen or water abundance; no inversion to weight percent is performed. Their coverage differs from the larger reduced-data archive.",
        "zero_note": "Rows are time bins or acquisition averages. The labelled sol identifies product context; an averaging interval can span several sols. Read the source field definitions before combining counts or applying normalization. Source coordinates describe observation endpoints, not an inferred subsurface sample position.",
    },
    "mb": {
        "title": "Spirit and Opportunity · Mössbauer relative Fe phase fractions",
        "instrument": "Mössbauer", "mission": "Spirit / Opportunity", "source": MB,
        "basis": "Percentage of total iron assigned to Fe-bearing phases from f-factor-corrected spectral peak areas, plus Fe3+/total Fe ratios and absolute errors. These are not whole-rock mineral weight percentages. Parent-phase totals and component subspectra overlap and must not be added together. Rows can include alternate fits and poor-statistics observations; counts do not represent unique samples.",
        "zero_note": "The PDS labels define zero as a doublet or sextet not used in the least-squares fit; it is not a confirmed absence of that mineral. Sample preparation and sol are encoded in the original sample name and documented in the label.",
    },
}


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def packed(value):
    return (json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode()


def text(element, name, default=""):
    value = element.findtext(PDS + name)
    return " ".join(value.split()) if value is not None else default


def fetch(url, fresh=False):
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.hostname != HOST:
        raise ValueError("Unexpected source: " + url)
    CACHE.mkdir(parents=True, exist_ok=True)
    cache = CACHE / sha(url.encode())
    if cache.exists() and not fresh:
        return cache.read_bytes()
    for attempt in range(3):
        try:
            with urlopen(Request(url, headers={"User-Agent": "Mar-to-gis scientific snapshot/2.0"}), timeout=35) as response:
                if urlparse(response.geturl()).hostname != HOST:
                    raise ValueError("Unexpected archive redirect")
                raw = response.read(MAX_BYTES + 1)
            if not raw or len(raw) > MAX_BYTES or raw[:500].lstrip().lower().startswith(b"<html"):
                raise ValueError("Empty, oversized, or HTML source product: " + url)
            temporary = cache.with_suffix(".tmp")
            temporary.write_bytes(raw)
            temporary.replace(cache)
            return raw
        except (OSError, TimeoutError):
            if attempt == 2:
                raise
            time.sleep(attempt + 1)


def local_record(url, raw, relative):
    return {"source": url, "file": relative, "bytes": len(raw), "sha256": sha(raw)}


def inventory(raw):
    rows = list(csv.reader(io.StringIO(raw.decode("utf-8-sig")), strict=True))
    lids = []
    for row in rows:
        if len(row) != 2 or row[0] != "P" or "::" not in row[1]:
            raise ValueError("Unexpected collection inventory record")
        lid, version = row[1].split("::")
        lids.append((lid, version, lid.rsplit(":", 1)[-1]))
    if len(set(lid for lid, _, _ in lids)) != len(lids):
        raise ValueError("Duplicate logical identifiers in inventory")
    return lids


def schema_field(element):
    result = {k: text(element, k) for k in ("name", "data_type", "unit", "description")}
    result["number"] = int(text(element, "field_number"))
    if element.tag == PDS + "Field_Binary":
        result["location"] = int(text(element, "field_location"))
        result["length"] = int(text(element, "field_length"))
    special = element.find(PDS + "Special_Constants")
    if special is not None:
        result["special_constants"] = {c.tag.rsplit("}", 1)[-1]: c.text for c in special}
    return result


def numeric(raw, dtype):
    if not raw.strip():
        return None
    try:
        if dtype in ("ASCII_Integer", "ASCII_NonNegative_Integer"):
            return int(raw)
        if dtype in ("ASCII_Real", "ASCII_Numeric_Base16"):
            n = float(raw)
            return n if math.isfinite(n) else raw
    except ValueError:
        # Preserve qualifiers and source missing markers instead of guessing.
        return raw
    return raw


def parse_product(data, label, filename):
    root = ET.fromstring(label)
    if root.tag != PDS + "Product_Observational":
        raise ValueError("Expected PDS4 observational product")
    ident = root.find(PDS + "Identification_Area")
    areas = [a for a in root.findall(PDS + "File_Area_Observational")
             if a.findtext(PDS + "File/" + PDS + "file_name", "").lower() == filename.lower()]
    if len(areas) != 1:
        raise ValueError("Label does not identify exactly one downloaded file: " + filename)
    area = areas[0]
    table_nodes = [n for n in area if n.tag in (PDS + "Table_Delimited", PDS + "Table_Binary")]
    if len(table_nodes) != 1:
        raise ValueError("Unexpected table structure: " + filename)
    table = table_nodes[0]
    offset = int(text(table, "offset"))
    count = int(text(table, "records"))
    if not 0 <= offset < len(data) or count <= 0:
        raise ValueError("Invalid offset or record count: " + filename)
    binary = table.tag.endswith("Table_Binary")
    record = table.find(PDS + ("Record_Binary" if binary else "Record_Delimited"))
    if int(text(record, "groups")) != 0:
        raise ValueError("Grouped fields require a separate decoder")
    fields = [schema_field(el) for el in record if el.tag in (PDS + "Field_Delimited", PDS + "Field_Binary")]
    if len(fields) != int(text(record, "fields")) or [f["number"] for f in fields] != list(range(1, len(fields) + 1)):
        raise ValueError("Invalid field sequence")
    rows = []
    if binary:
        length = int(text(record, "record_length"))
        if len(data) != offset + count * length:
            raise ValueError("Binary size disagrees with PDS label: " + filename)
        formats = {"IEEE754MSBSingle": ">f", "IEEE754MSBDouble": ">d", "UnsignedMSB4": ">I", "UnsignedMSB2": ">H", "UnsignedByte": ">B", "SignedMSB4": ">i", "SignedMSB2": ">h"}
        for i in range(count):
            row = []
            for field in fields:
                start = offset + i * length + field["location"] - 1
                raw = data[start:start + field["length"]]
                if field["location"] - 1 + field["length"] > length:
                    raise ValueError("Field outside record")
                if field["data_type"] == "ASCII_String":
                    value = raw.decode("ascii")
                elif field["data_type"] in formats:
                    value = struct.unpack(formats[field["data_type"]], raw)[0]
                    if isinstance(value, float) and not math.isfinite(value):
                        value = "nonfinite:" + raw.hex()
                else:
                    raise ValueError("Unsupported binary field: " + field["data_type"])
                row.append(value)
            rows.append(row)
    else:
        if text(table, "field_delimiter") != "Comma":
            raise ValueError("Unsupported delimiter")
        try:
            decoded = data[offset:].decode("utf-8-sig")
        except UnicodeDecodeError:
            decoded = data[offset:].decode("cp1252")
        raw_rows = list(csv.reader(io.StringIO(decoded), strict=True))
        if len(raw_rows) < count:
            raise ValueError("CSV shorter than declared records")
        if any(any(value.strip() for value in row) for row in raw_rows[count:]):
            raise ValueError("CSV has undeclared nonempty records: " + filename)
        for raw in raw_rows[:count]:
            if len(raw) != len(fields):
                raise ValueError("CSV width disagrees with label: " + filename)
            rows.append([numeric(v, f["data_type"]) for v, f in zip(raw, fields)])
    sol_nodes = root.findall(".//{*}sol_number")
    sol = int(sol_nodes[0].text) if sol_nodes and sol_nodes[0].text.isdigit() else None
    result = {
        "schema": 1, "id": text(ident, "logical_identifier"), "version": text(ident, "version_id"),
        "title": text(ident, "title"), "description": text(table, "description"),
        "sol": sol, "source_table_offset_bytes": offset, "row_count": len(rows),
        "fields": fields, "rows": rows,
    }
    if ":mer_mb_derived:" in result["id"]:
        result["row_kinds"] = ["observation" if re.match(r"^[AB]\d{3,4}[A-Z]{2}\d", str(row[1])) else "source_note" for row in rows]
        result["measurement_row_count"] = result["row_kinds"].count("observation")
        if not result["measurement_row_count"] or any(kind == "source_note" and any(v is not None for v in row[2:]) for kind, row in zip(result["row_kinds"], rows)):
            raise ValueError("Unrecognized Mössbauer table record")
    else:
        result["measurement_row_count"] = len(rows)
    return result


def check_source(path, spec, archive=OUT):
    if not str(path.resolve()).startswith(str(archive.resolve()) + "/"):
        raise ValueError("Path escapes archive")
    raw = path.read_bytes()
    if len(raw) != spec["bytes"] or sha(raw) != spec["sha256"]:
        raise ValueError("Pinned source integrity failure: " + str(path))
    return raw


def refresh():
    sources = []
    specs = []
    for group, base, name in (("pixl", PIXL, "collection_data_oxides_pmc_inventory.csv"), ("dan", DAN, "collection_data_science_derived_inventory.csv")):
        raw = fetch(base + name, fresh=True)
        source = local_record(base + name, raw, group + "/" + name)
        sources.append((source, raw))
        entries = inventory(raw)
        if group == "pixl":
            for lid, version, product in entries:
                match = re.fullmatch(r"ps__(\d{4})_[a-z0-9_]*rqc[a-z0-9_]*", product)
                if match:
                    specs.append((group, base + "sol_" + match[1].zfill(5) + "/", product, ".csv", lid, version))
            raw_summary = fetch(base + "target_summary.csv", fresh=True)
            label_summary = fetch(base + "target_summary.xml", fresh=True)
            parse_product(raw_summary, label_summary, "target_summary.csv")
            for name, content in (("target_summary.csv", raw_summary), ("target_summary.xml", label_summary)):
                sources.append((local_record(base + name, content, group + "/" + name), content))
        else:
            for lid, version, product in entries:
                match = re.fullmatch(r"dna_\d+(raa|rap)(\d{4})[a-z0-9_]*", product)
                if not match:
                    raise ValueError("Unexpected DAN derived product: " + product)
                specs.append((group, base + "sol" + match[2] + "/", product, ".dat", lid, version))
    for rover in "ab":
        specs.append(("mb", MB, "mer" + rover + "_mb_pct_total_fe", ".csv", None, None))
    if not 3 < len(specs) < 10000:
        raise ValueError("Unexpected discovery count")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    temporary = tempfile.TemporaryDirectory(prefix="additional-stage-", dir=OUT.parent)
    stage = Path(temporary.name)

    def product(spec):
        group, base, name, extension, lid, version = spec
        label = fetch(base + name + ".xml")
        data = fetch(base + name + extension)
        decoded = parse_product(data, label, name + extension)
        if lid and (decoded["id"] != lid or decoded["version"] != version):
            # Refresh cached bytes if a product label was versioned in place.
            label = fetch(base + name + ".xml", fresh=True)
            data = fetch(base + name + extension, fresh=True)
            decoded = parse_product(data, label, name + extension)
            if decoded["id"] != lid or decoded["version"] != version:
                raise ValueError("Inventory version disagrees with product label: " + name)
        dest = stage / group
        dest.mkdir(exist_ok=True)
        for filename, content in ((name + extension, data), (name + ".xml", label)):
            (dest / filename).write_bytes(content)
        return {"group": group, "id": decoded["id"], "version": decoded["version"],
                "data": local_record(base + name + extension, data, group + "/" + name + extension),
                "label": local_record(base + name + ".xml", label, group + "/" + name + ".xml")}

    products = []
    errors = []
    with ThreadPoolExecutor(max_workers=12) as pool:
        jobs = {pool.submit(product, spec): spec for spec in specs}
        for n, future in enumerate(as_completed(jobs), 1):
            try:
                products.append(future.result())
            except Exception as exc:
                errors.append(jobs[future][2] + ": " + str(exc))
            if n % 100 == 0 or n == len(specs):
                print("Rover archive:", n, "/", len(specs), "checked;", len(errors), "errors", flush=True)
    if errors:
        temporary.cleanup()
        raise ValueError("Incomplete snapshot; manifest unchanged. " + "; ".join(errors[:12]))
    for spec, raw in sources:
        dest = stage / spec["file"]
        dest.parent.mkdir(exist_ok=True)
        dest.write_bytes(raw)
    products.sort(key=lambda p: (p["group"], p["id"]))
    manifest = {"schema": 1, "sources": [s for s, _ in sources], "products": products,
                "selection": "All primary PIXL RQC combined-detector products in the pinned PMC inventory; all primary DAN science-derived RAA/RAP products in its pinned inventory; both MER relative Fe abundance tables. Separate PIXL A/B detectors, reduced DAN streams, and spectra are not mirrored."}
    (stage / "manifest.json").write_bytes(packed(manifest))
    promote(stage, temporary)


def promote(stage, temporary):
    # Complete all derived checks, including coverage and target identity, before
    # touching a previously published snapshot.
    try:
        candidate_index = stage / "derived-index.json"
        build(archive=stage, index_destination=candidate_index)
        index_bytes = candidate_index.read_bytes()
        candidate_index.unlink()
    except BaseException:
        temporary.cleanup()
        raise
    backup = stage.with_name(stage.name + "-previous")
    index_temp = WEB / "rover-sensors.tmp"
    index_temp.write_bytes(index_bytes)
    if OUT.exists():
        OUT.rename(backup)
    promoted = False
    try:
        stage.rename(OUT)
        promoted = True
        index_temp.replace(WEB / "rover-sensors.json")
    except BaseException:
        if promoted:
            shutil.rmtree(OUT)
        if backup.exists():
            backup.rename(OUT)
        temporary.cleanup()
        raise
    temporary.cleanup()
    if backup.exists():
        shutil.rmtree(backup)


def restore():
    """Restore a reviewed manifest without discovery or content substitution."""
    manifest_bytes = (OUT / "manifest.json").read_bytes()
    manifest = json.loads(manifest_bytes)
    entries = list(manifest["sources"])
    for product in manifest["products"]:
        entries.extend((product["data"], product["label"]))
    if not 2 < len(entries) < 30000:
        raise ValueError("Unexpected pinned source count")
    by_path = {}
    for entry in entries:
        relative = Path(entry["file"])
        if relative.is_absolute() or ".." in relative.parts or len(relative.parts) != 2:
            raise ValueError("Unsafe pinned source path")
        if entry["file"] in by_path and by_path[entry["file"]] != entry:
            raise ValueError("Conflicting pinned file entries")
        by_path[entry["file"]] = entry
    temporary = tempfile.TemporaryDirectory(prefix="additional-stage-", dir=OUT.parent)
    stage = Path(temporary.name)

    def file(entry):
        try:
            raw = check_source(OUT / entry["file"], entry)
        except (OSError, ValueError):
            raw = fetch(entry["source"])
            if len(raw) != entry["bytes"] or sha(raw) != entry["sha256"]:
                raw = fetch(entry["source"], fresh=True)
            if len(raw) != entry["bytes"] or sha(raw) != entry["sha256"]:
                raise ValueError("Source no longer matches pinned bytes: " + entry["file"])
        destination = stage / entry["file"]
        destination.parent.mkdir(exist_ok=True)
        destination.write_bytes(raw)

    errors = []
    with ThreadPoolExecutor(max_workers=12) as pool:
        jobs = {pool.submit(file, entry): entry for entry in by_path.values()}
        for n, future in enumerate(as_completed(jobs), 1):
            try:
                future.result()
            except Exception as exc:
                errors.append(str(exc))
            if n % 250 == 0 or n == len(jobs):
                print("Pinned rover restore:", n, "/", len(jobs), "files;", len(errors), "errors", flush=True)
    if errors:
        temporary.cleanup()
        raise ValueError("Pinned restore failed; previous snapshot unchanged. " + "; ".join(errors[:12]))
    (stage / "manifest.json").write_bytes(manifest_bytes)
    promote(stage, temporary)


def build(verify=False, archive=OUT, index_destination=None):
    path = archive / "manifest.json"
    if not path.exists():
        raise ValueError("Missing pinned snapshot. Run python scripts/build_rover_sensors.py --refresh")
    manifest = json.loads(path.read_bytes())
    for source in manifest["sources"]:
        check_source(archive / source["file"], source, archive)
    summary_path = archive / "pixl" / "target_summary.csv"
    target_rows = list(csv.DictReader(io.StringIO(summary_path.read_text(encoding="utf-8-sig"))))
    targets = {int(row["PIXL RTT"]): row for row in target_rows}
    if len(targets) != len(target_rows):
        raise ValueError("Duplicate PIXL RTT in target summary")
    groups = {key: dict(value, id=key, products=[]) for key, value in GROUPS.items()}
    products = manifest["products"]
    if set(p["group"] for p in products) != set(GROUPS) or len({p["id"] for p in products}) != len(products):
        raise ValueError("Missing group or duplicate product")
    for product in products:
        data = check_source(archive / product["data"]["file"], product["data"], archive)
        label = check_source(archive / product["label"]["file"], product["label"], archive)
        decoded = parse_product(data, label, Path(product["data"]["file"]).name)
        if decoded["id"] != product["id"] or decoded["version"] != product["version"]:
            raise ValueError("Pinned identifier changed")
        name = Path(product["data"]["file"]).stem
        decoded["source"] = product["data"]["source"]
        decoded["source_label"] = product["label"]["source"]
        decoded["source_sha256"] = product["data"]["sha256"]
        decoded["label_sha256"] = product["label"]["sha256"]
        relative_json = product["group"] + "/" + name + ".json"
        item = {"id": decoded["id"], "version": decoded["version"], "title": decoded["title"],
                "sol": decoded["sol"], "rows": decoded["row_count"], "measurement_rows": decoded["measurement_row_count"],
                "json": "archive-data/additional/" + relative_json,
                "data": "archive-data/additional/" + product["data"]["file"],
                "label": "archive-data/additional/" + product["label"]["file"],
                "source": product["data"]["source"]}
        if product["group"] == "dan":
            item["mode"] = "Active (RAA)" if "raa" in name else "Passive (RAP)"
        if product["group"] == "mb":
            item["mission"] = "Spirit" if name.startswith("mera_") else "Opportunity"
        if product["group"] == "pixl":
            # Filename RTT is documented by the PIXL User Guide, section 1.6.
            # Verify sol agreement with the target summary before joining names.
            rtt_match = re.search(r"rqc__\d{7}(\d{9})", name)
            target = targets.get(int(rtt_match[1])) if rtt_match else None
            if target:
                sol_from_name = int(re.match(r"ps__(\d{4})", name)[1])
                if int(target["Sol"]) != sol_from_name:
                    raise ValueError("PIXL summary sol/RTT disagreement")
                decoded["target_context"] = target
                item.update(sol=sol_from_name, target=target["Target Name"], preparation=target["Sample Preparation"], target_type=target["Target Type"])
            else:
                raise ValueError("PIXL product missing exact RTT/sol context: " + name)
        content = packed(decoded)
        item["json_sha256"] = sha(content)
        output = archive / relative_json
        if verify:
            if output.read_bytes() != content:
                raise ValueError("Derived table differs from pinned bytes: " + name)
        else:
            output.write_bytes(content)
        groups[product["group"]]["products"].append(item)
    for key, group in groups.items():
        group["products"].sort(key=lambda p: (p["sol"] if p["sol"] is not None else -1, p["id"]))
        group["imported_products"] = len(group["products"])
        group["table_records"] = sum(p["rows"] for p in group["products"])
        group["measurement_rows"] = sum(p["measurement_rows"] for p in group["products"])
        if key in ("pixl", "dan"):
            filename = "collection_data_oxides_pmc_inventory.csv" if key == "pixl" else "collection_data_science_derived_inventory.csv"
            entries = inventory((archive / key / filename).read_bytes())
            group["inventory_products"] = len(entries)
            required = sum("rqc" in p for _, _, p in entries) if key == "pixl" else len(entries)
            if required != group["imported_products"]:
                raise ValueError("Incomplete selected collection: " + key)
            group["selected_available_products"] = required
            group["sol_range"] = [min(p["sol"] for p in group["products"]), max(p["sol"] for p in group["products"])]
        else:
            group["inventory_products"] = group["selected_available_products"] = 2
            if group["imported_products"] != 2:
                raise ValueError("Missing MER rover")
    index = {"schema": 1, "manifest_sha256": sha(path.read_bytes()), "selection": manifest["selection"],
             "geography": "No inferred geographic joins. DAN retains source endpoint coordinates with its source definition; PIXL and MER tables remain observation/sample-space data.",
             "groups": list(groups.values())}
    content = packed(index)
    output = index_destination or WEB / "rover-sensors.json"
    if verify:
        if output.read_bytes() != content:
            raise ValueError("Rover sensor index changed")
    else:
        output.write_bytes(content)
    print("Rover sensors " + ("verified" if verify else "built") + ": " + "; ".join(f"{k}: {g['imported_products']} products, {g['measurement_rows']} rows" for k, g in groups.items()), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refresh", action="store_true")
    parser.add_argument("--restore", action="store_true")
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    if sum((args.refresh, args.restore, args.verify)) > 1:
        parser.error("--refresh, --restore and --verify are separate operations")
    if args.refresh:
        refresh()
    elif args.restore:
        restore()
    else:
        build(verify=args.verify)
