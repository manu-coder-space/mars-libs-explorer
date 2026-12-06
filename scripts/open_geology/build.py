"""Build reproducible spectral and geochemical evidence for the static site."""
import json
import subprocess
from pathlib import Path

import numpy as np
import pandas as pd

from vendor.eis_correlation import correlation_matrix
from vendor.pygmi_continuum import phull

DIST = Path(__file__).resolve().parents[2] / "dist"
OUTPUT = DIST / "Mar-to-gis/open-geology.json"


def chemistry(instrument):
    manifest = json.loads((DIST / f"data/{instrument}.json").read_text())
    samples = []
    for filename in manifest["point_files"]:
        for point in json.loads((DIST / filename).read_text()):
            if not point["is_calibration"]:
                samples.append(point["oxides"])
    frame = pd.DataFrame(samples).reindex(columns=manifest["oxides"]).astype(float)
    frame = frame.replace([np.inf, -np.inf], np.nan)
    valid = frame.notna().astype(int)
    counts = valid.T @ valid
    matrix = correlation_matrix(frame, correlation_method="spearman", min_periods=3)
    pairs = []
    for i, a in enumerate(frame.columns):
        for b in frame.columns[i + 1:]:
            rho = matrix.loc[a, b]
            pairs.append(dict(a=a, b=b, n=int(counts.loc[a, b]), rho=round(rho, 5) if pd.notna(rho) else None))
    return dict(points=len(frame), pairs=pairs, source=f"data/{instrument}.json",
                archive=manifest["archive_version"])


def spectral():
    swir = json.loads((DIST / "data/zhurong.json").read_text())["swir"]
    wave = np.array(swir["wavelength_nm"])
    if not np.allclose(np.diff(wave), np.diff(wave)[0]) or np.diff(wave)[0] <= 0:
        raise ValueError("PyGMI index hull requires evenly spaced increasing wavelengths")
    results = []
    for record in swir["spectra"]:
        y = np.array(record["reflectance"], dtype=float)
        if len(y) != len(wave) or not np.all(np.isfinite(y)) or np.any(y <= 0):
            raise ValueError(f"Invalid reflectance for {record['id']}")
        depth = 1 - y / phull(y)
        idx = int(np.argmax(depth))
        results.append(dict(id=record["id"], target=record["target"], sol=record["sol"],
                            center_nm=float(wave[idx]), depth=round(float(depth[idx]), 6)))
    return dict(source=swir["source_url"], spectra=results)


if __name__ == "__main__":
    evidence = dict(chemistry={k: chemistry(k) for k in ("chemcam", "supercam")}, swir=spectral())
    evidence["jezero"] = json.loads(subprocess.check_output(["node", Path(__file__).with_name("jezero.cjs")]))
    assert sum(group["points"] for group in evidence["jezero"].values()) == evidence["chemistry"]["supercam"]["points"]
    OUTPUT.write_text(json.dumps(evidence, indent=2, allow_nan=False) + "\n")
