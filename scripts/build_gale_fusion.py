#!/usr/bin/env python3
"""Build traceable sol-level context without equating samples, locations, or bases."""
import csv
import hashlib
import json
import math
import sys
from collections import defaultdict
from pathlib import Path
from statistics import median
import xml.etree.ElementTree as ET

DIST = Path(__file__).resolve().parents[1] / "dist"
GIS = DIST / "Mar-to-gis"
ARCH = GIS / "archive-data"
OUT = GIS / "gale-fusion.json"
OXIDES = ("SiO2", "TiO2", "Al2O3", "FeOT", "MgO", "CaO", "Na2O", "K2O")
PDS = "{http://pds.nasa.gov/pds4/pds/v1}"
ASSOCIATION = (
    "Same mission and recorded sol only; no sample equivalence or spatial colocation is assumed. "
    "APXS uses measurement-start sol, ChemCam and CheMin use archived acquisition sol, and SAM "
    "uses the explicitly labeled sample-collection or experiment sol. CheMin acquisition can occur "
    "after collection. Individual product bases, revisions, and repeated measurements are retained; "
    "results from different instruments are not merged."
)


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def num(value):
    try:
        x = float(value)
        return x if math.isfinite(x) else None
    except (TypeError, ValueError):
        return None


def sol(value):
    x = num(value)
    return int(x) if x is not None and x >= 0 and x.is_integer() else None


def text(element):
    return " ".join("".join(element.itertext()).split()) if element is not None else ""


def label_text(root, key):
    return [text(e) for e in root.iter() if e.tag.rsplit("}", 1)[-1] == key and text(e)]


def child_text(root, path):
    return text(root.find("/".join(PDS + part for part in path.split("/"))))


def table(path, encoding):
    with path.open(encoding=encoding, newline="") as stream:
        reader = csv.DictReader(stream)
        rows = list(reader)
    if not any(any(value and value.strip() for value in row.values()) for row in rows) or any(None in row for row in rows):
        raise ValueError(f"Empty or malformed table: {path}")
    return rows


def stats(points, key):
    values = [p.get("oxides", {}).get(key) for p in points]
    values = [x for x in values if isinstance(x, (int, float)) and not isinstance(x, bool)
              and math.isfinite(x) and x >= 0]
    return {"median": round(median(values), 4), "n": len(values)} if values else None


def product_metadata(root, product, rows):
    area = root.find(PDS + "File_Area_Observational")
    table_node = area.find(PDS + "Table_Delimited") if area is not None else None
    if table_node is None:
        raise ValueError(f"Missing observational table: {product['label']}")
    declared = child_text(table_node, "records")
    record_count = sum(any(value and value.strip() for value in row.values()) for row in rows)
    warnings = []
    if declared and int(declared) != record_count:
        # Retain the original table and disclose archival metadata inconsistencies.
        warnings.append(f"PDS label declares {declared} records; the CSV contains {record_count} nonempty data records.")
    fields = {}
    for field in table_node.findall(f"{PDS}Record_Delimited/{PDS}Field_Delimited"):
        name = child_text(field, "name")
        fields[name] = {"description": child_text(field, "description"),
                        "unit": child_text(field, "unit") or None}
    return {
        "file": product["file"], "source": product["source"],
        "label_file": product["label"], "label_source": product.get("label_source"),
        "sha256": product["sha256"], "label_sha256": product["label_sha256"],
        "logical_identifier": child_text(root, "Identification_Area/logical_identifier"),
        "version_id": child_text(root, "Identification_Area/version_id"),
        "table_description": child_text(table_node, "description"),
        "fields": fields, "record_count": record_count, "blank_csv_records_ignored": len(rows) - record_count,
        "label_record_count": int(declared) if declared else None, "warnings": warnings,
        "row_number_basis": "1-based CSV record number including the header; not a physical line number",
    }


def build():
    apxs, chemin, sam = defaultdict(list), defaultdict(list), defaultdict(list)
    manifest_hashes, products = {}, {}
    for group in ("apxs", "chemin"):
        manifest = ARCH / group / "manifest.json"
        if not manifest.is_file():
            raise ValueError(f"Required validated archive manifest is missing: {manifest}")
        manifest_hashes[group] = digest(manifest)
        selected = [p for p in read(manifest)["products"] if p["mission"] == "Curiosity"]
        if not selected:
            raise ValueError(f"No Curiosity products in {manifest}")
        for product in selected:
            path, label = ARCH / group / product["file"], ARCH / group / product["label"]
            if digest(path) != product["sha256"] or digest(label) != product["label_sha256"]:
                raise ValueError(f"Archive hash mismatch: {product['file']}")
            root = ET.parse(label).getroot()
            rows = table(path, product.get("encoding", "utf-8-sig"))
            metadata = product_metadata(root, product, rows)
            metadata["instrument"] = "APXS" if group == "apxs" else "CheMin"
            products[product["file"]] = metadata
            if group == "apxs":
                for index, row in enumerate(rows, 2):
                    if not any(value and value.strip() for value in row.values()):
                        continue
                    s = sol(row.get("Sol") or row.get("sol"))
                    if s is None:
                        raise ValueError(f"Invalid APXS sol: {product['file']} record {index}")
                    columns = {key: ("FeO" if key == "FeOT" else key) for key in OXIDES}
                    apxs[s].append({
                        "id": product["file"] + ":" + str(index), "target": row.get("Target"),
                        "sol_kind": "measurement_start", "measurement_start": row.get("Start_Time") or row.get("Start Time"),
                        "strat_group": row.get("Strat_group_formal") or row.get("Strat_group"),
                        "formation": row.get("Strat_fm") or row.get("Strat_formation"),
                        "member": row.get("Strat_mbr") or row.get("Strat_member"),
                        "quality": row.get("Quality"),
                        "preparation": row.get("Preparation_method") or row.get("Preparation method"),
                        "duplicate_measurement": row.get("Duplicate_measurement"),
                        "oxides": {key: num(row.get(column + "_pct")) for key, column in columns.items()},
                        "reported_errors": {key: num(row.get(column + "_err")) for key, column in columns.items()},
                        "source": product["source"], "source_file": product["file"], "source_row": index,
                        "source_columns": row,
                        "northing_native_m": num(row.get("Northing_m") or row.get("Northing")),
                        "easting_native_m": num(row.get("Easting_m") or row.get("Easting")),
                    })
            else:
                sols = {sol(value) for value in label_text(root, "sol_number")}
                sols.discard(None)
                if len(sols) != 1:
                    raise ValueError(f"Missing or ambiguous CheMin acquisition sol: {product['label']}")
                s = next(iter(sols))
                minerals = []
                for index, row in enumerate(rows, 2):
                    if not any(value and value.strip() for value in row.values()):
                        continue
                    if not row.get("MINERAL"):
                        raise ValueError(f"Missing CheMin mineral: {product['file']} record {index}")
                    minerals.append({"mineral": row["MINERAL"], "reported_percent": num(row.get("PERCENT")),
                                     "reported_error": num(row.get("ERROR")), "source_row": index,
                                     "source_columns": row})
                chemin[s].append({
                    "id": product["file"], "sol_kind": "acquisition", "source": product["source"],
                    "source_file": product["file"], "label_file": product["label"],
                    "logical_identifier": metadata["logical_identifier"], "version_id": metadata["version_id"],
                    "description": metadata["table_description"], "minerals": minerals,
                })

    # SAM contributes to the wanted sols before the ChemCam scan, including SAM-only sols.
    spath = DIST / "data/spectroscopy.json"
    for evidence in read(spath)["observations"]:
        if evidence.get("mission_key") == "chemcam" and "SAM" in evidence.get("method", ""):
            s = sol(evidence.get("sol"))
            if s is None or not evidence.get("sol_kind"):
                raise ValueError(f"SAM evidence requires a sol and its basis: {evidence.get('id')}")
            sam[s].append({key: evidence.get(key) for key in (
                "id", "target", "method", "summary", "source_url", "category", "sol", "sols",
                "sol_kind", "evidence_status", "organic_interpretation", "source_ids", "location_provenance")})
    if not sam:
        raise ValueError("Required curated SAM evidence is missing")

    wanted_sols = set(apxs) | set(chemin) | set(sam)
    meta_path = DIST / "data/chemcam.json"
    meta, by_sol, chunk_hashes = read(meta_path), defaultdict(list), {}
    expected_chunks = {entry["file"]: entry for entry in meta.get("packaging", {}).get("chunks", [])}
    if not meta["point_files"]:
        raise ValueError("No ChemCam point files")
    for name in meta["point_files"]:
        path = DIST / name
        chunk_hashes[name] = digest(path)
        expected = expected_chunks.get(name)
        if expected and chunk_hashes[name] != expected["sha256"]:
            raise ValueError(f"ChemCam chunk hash mismatch: {name}")
        for point in read(path):
            if not point.get("is_calibration") and point.get("sol") in wanted_sols:
                by_sol[point["sol"]].append(point)
    if not by_sol:
        raise ValueError("No science ChemCam points on the selected sols")

    output = []
    for s in sorted(wanted_sols):
        points, positions = by_sol[s], {}
        same_target = defaultdict(list)
        for record in apxs[s]:
            same_target[(record.get("target") or "").strip().casefold()].append(record)
        for group in same_target.values():
            for record in group:
                record["same_sol_target_record_count"] = len(group)
        for point in points:
            location = point.get("location")
            if location and num(location.get("lat")) is not None and num(location.get("lon")) is not None:
                positions[(location["lat"], location["lon"])] = {
                    "lat": location["lat"], "lon": location["lon"], "kind": "ChemCam rover-position proxy"}
        output.append({"sol": s, "apxs": apxs[s], "chemin": chemin[s], "sam": sam[s],
                       "chemcam": {"n": len(points), "ids": [p["id"] for p in points],
                                   "quality_flagged_count": sum(bool(p.get("quality_flags")) for p in points),
                                   "positions": list(positions.values()),
                                   "oxides": {key: stats(points, key) for key in OXIDES}}})
    return {"schema": 2, "mission": "Curiosity", "association": ASSOCIATION,
            "manifest_sha256": manifest_hashes, "chemcam_sha256": digest(meta_path),
            "chemcam_chunk_sha256": chunk_hashes, "spectroscopy_sha256": digest(spath),
            "products": products, "sols": output}


def validate(data):
    assert len({row["sol"] for row in data["sols"]}) == len(data["sols"])
    for row in data["sols"]:
        assert row["chemcam"]["n"] == len(set(row["chemcam"]["ids"]))
        for group in ("apxs", "chemin", "sam"):
            assert len({p["id"] for p in row[group]}) == len(row[group])
        for record in row["sam"]:
            assert record["sol_kind"] and record["sol"] == row["sol"]


if __name__ == "__main__":
    data = build()
    validate(data)
    if "--verify" in sys.argv:
        assert read(OUT) == data, "Gale fusion is stale; rebuild it before deployment"
    else:
        temporary = OUT.with_suffix(".tmp")
        temporary.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n", encoding="utf-8")
        temporary.replace(OUT)
    print("Gale sol fusion:", len(data["sols"]), "sols;",
          sum(len(r["apxs"]) for r in data["sols"]), "APXS records;",
          sum(len(r["chemin"]) for r in data["sols"]), "CheMin products;",
          sum(bool(r["apxs"] and r["chemcam"]["n"]) for r in data["sols"]), "APXS/LIBS shared sols;",
          sum(bool(r["chemin"] and r["chemcam"]["n"]) for r in data["sols"]), "XRD/LIBS shared sols;",
          sum(len(r["sam"]) for r in data["sols"]), "SAM evidence records.")
