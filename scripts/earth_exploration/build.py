"""Refresh the bounded Timmins demonstration from the Ontario Geological Survey."""
import argparse
import gzip
import json
from datetime import date
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

BASE = "https://ws.lioservices.lrc.gov.on.ca/arcgis2/rest/services/GeologyOntario/GeologyOntario_Map/MapServer"
AREA = [-81.30, 48.44, -81.16, 48.52]
LAYERS = {46: "Occurrences", 47: "Drill collars", 50: "Assessment footprints", 54: "Faults", 56: "Dikes", 57: "Bedrock"}
OUT = Path(__file__).resolve().parents[2] / "dist/earth-exploration/timmins.json.gz"


def request(layer, **params):
    url = f"{BASE}/{layer}/query?" + urlencode(params)
    with urlopen(url, timeout=60) as response:
        result = json.load(response)
    if "error" in result:
        raise ValueError(result["error"])
    return result


def build():
    groups = {}
    for layer, name in LAYERS.items():
        ids = request(layer, geometry=",".join(map(str, AREA)), geometryType="esriGeometryEnvelope",
                      inSR=4326, spatialRel="esriSpatialRelIntersects", returnIdsOnly="true", f="json")["objectIds"]
        ids = sorted(set(ids))
        rows = []
        for start in range(0, len(ids), 150):
            batch = ids[start:start + 150]
            data = request(layer, objectIds=",".join(map(str, batch)), outFields="*", outSR=4326,
                           maxAllowableOffset="0.00015", f="geojson")
            if {r["properties"]["OBJECTID"] for r in data["features"]} != set(batch):
                raise ValueError(f"Incomplete response for layer {layer}")
            rows.extend(data["features"])
        groups[name] = {"source": f"{BASE}/{layer}", "features": rows}
    data = {"title": "Timmins · Porcupine district", "bounds": AREA, "retrieved": str(date.today()),
            "layers": groups}
    raw = json.dumps(data, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()
    tmp = OUT.with_suffix(".tmp")
    tmp.write_bytes(gzip.compress(raw, mtime=0))
    tmp.replace(OUT)
    print({name: len(g["features"]) for name, g in groups.items()})


if __name__ == "__main__":
    build()
