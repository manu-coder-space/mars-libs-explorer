#!/usr/bin/env python3
"""Compile the public coverage ledger from the actual validated local products.

This ledger describes the implemented workspaces and imported coverage, never
claims every instrument archive has been copied, and never asserts deployment.
The workflow runs the scientific validators before publishing this ledger.
"""
from collections import Counter
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
GIS = DIST / "Mar-to-gis"
OUT = GIS / "multisensor-release.json"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build():
    chemcam = read(DIST / "data/chemcam.json")
    supercam = read(DIST / "data/supercam.json")
    spectroscopy = read(DIST / "data/spectroscopy.json")
    fusion = read(GIS / "fusion-data.json")
    gale = read(GIS / "gale-fusion.json")
    apxs = read(GIS / "archive-data/apxs/manifest.json")
    chemin = read(GIS / "archive-data/chemin/manifest.json")
    rover = read(GIS / "rover-sensors.json")
    orbital = read(GIS / "orbital-manifest.json")
    groups = {g["id"]: g for g in rover["groups"]}
    assert set(groups) == {"pixl", "dan", "mb"}, "Missing rover instrument"
    assert all(g["imported_products"] > 0 and g["measurement_rows"] > 0 for g in groups.values())
    assert apxs["count"] and chemin["count"] and fusion["records"] and gale["sols"]
    layers = orbital["layers"]
    numeric = [x for x in layers if x["kind"] == "numeric_grid"]
    assert numeric and all(x["valid_count"] > 0 for x in numeric)
    assert any(x["instrument"] == "TES" for x in numeric)
    assert any(x["instrument"] == "GRS" for x in numeric)
    observations = spectroscopy["observations"]
    categories = Counter(x["category"] for x in observations)
    sam = [x for x in observations if x["mission_key"] == "chemcam"]
    sherloc = [x for x in observations if "SHERLOC" in (x.get("method") or "")]
    coverage = []

    def add(key, label, availability, coverage_text, units, spatial, page, source):
        coverage.append(dict(id=key, label=label, availability=availability,
                             coverage=coverage_text, units_and_basis=units,
                             spatial_support=spatial, page=page, source=source))

    c, s = chemcam["summary"], supercam["summary"]
    add("chemcam", "Curiosity · ChemCam LIBS", "Imported measurements",
        f"{c['science_point_count']:,} science records; sols {c['min_sol']}–{c['max_sol']}",
        "Archived oxide wt%; prediction errors and shot spread remain separate.",
        "Rover-position proxies; target footprints are not inferred.", "./?mission=chemcam",
        "https://pds-geosciences.wustl.edu/missions/msl/chemcam.htm")
    add("supercam_libs", "Perseverance · SuperCam LIBS", "Imported measurements",
        f"{s['science_points']:,} science records; sols {s['sol_min']}–{s['sol_max']}",
        "Archived oxide wt%; values are not renormalized.",
        "Rover localisation from exact site/drive joins; not laser footprints.", "./",
        "https://pds-geosciences.wustl.edu/missions/mars2020/supercam.htm")
    add("raman", "SuperCam Raman", "Published evidence + acquisition metadata",
        f"{categories['raman_mineral']} curated mineral records; {len(spectroscopy['raman_acquisitions'])} acquisition groups",
        "Published identifications and acquisition records; no quantitative mineral abundance.",
        "Contextual LIBS associations at matching rover proxies; acquisition does not imply detection.", "fusion.html",
        "https://doi.org/10.1029/2025JE008943")
    add("sherloc", "Perseverance · SHERLOC", "Published evidence",
        f"{len(sherloc)} curated evidence records",
        "Original published detection, candidate and unresolved-signal categories retained.",
        "Rover proxies; fluorescence is not a unique organic or biological identification.", "fusion.html",
        "https://pds-geosciences.wustl.edu/missions/mars2020/sherloc.htm")
    add("sam", "Curiosity · SAM", "Published evidence",
        f"{len(sam)} curated evidence records",
        "Published organic detections; no inferred concentrations or biological score.",
        "Sample collection and SAM experiment sols are distinguished; context is not sample equivalence.", "gale-fusion.html",
        "https://pds-geosciences.wustl.edu/missions/msl/sam.htm")
    add("apxs", "Curiosity, Spirit & Opportunity · APXS", "Imported measurements",
        f"{apxs['count']} original product tables; {sum(len(x['apxs']) for x in gale['sols']):,} Curiosity comparison records",
        "Original major-element oxides and trace concentrations; per-field units and precision errors retained.",
        "Curiosity comparison is by recorded sol. Native coordinates are retained without an unverified CRS conversion.", "gale-fusion.html",
        "https://pds-geosciences.wustl.edu/missions/msl/apxs.htm")
    add("chemin", "Curiosity · CheMin XRD", "Imported measurements",
        f"{chemin['count']} original mineral-table products, including processing variants",
        "Reported phase percentages and errors retain their product-specific basis; crystalline, amorphous and bulk fractions are not combined.",
        "Analysis sol can follow sample collection. Product counts are not independent sample counts.", "gale-fusion.html",
        "https://pds-geosciences.wustl.edu/missions/msl/chemin.htm")
    for key in ("pixl", "dan", "mb"):
        g = groups[key]
        add(key, g["title"], "Imported measurements",
            f"{g['imported_products']:,} imported products / {g['selected_available_products']:,} selected available; {g['measurement_rows']:,} table rows",
            g["basis"], g["zero_note"], "rover-sensors.html", g["source"])
    for instrument in ("TES", "GRS"):
        group = [x for x in numeric if x["instrument"] == instrument]
        add(instrument.lower(), f"Orbital · {instrument}", "Imported quantitative grids",
            f"{len(group)} numerical layers; {sum(x['valid_count'] for x in group):,} valid grid values across layers",
            "Layer-specific units, uncertainty, missing-value definitions and original source metadata are displayed in the inspector.",
            "Global orbital pixels have much larger spatial support than rover observations; sampling a grid cell is contextual only.",
            "orbital.html", group[0].get("source_url") or "https://ode.rsl.wustl.edu/mars/")
    footprints = orbital.get("footprints", {})
    hydrated = orbital.get("hydrated_sites", {})
    assert hydrated.get("count", 0) > 0, "Missing published hydrated-site catalog"
    assert all(footprints.get("by_instrument", {}).get(i, 0) > 0 for i in ("CRISM", "OMEGA", "THEMIS", "SHARAD", "MARSIS")), "Missing orbital instrument footprint coverage"
    for instrument in ("CRISM", "OMEGA", "THEMIS", "SHARAD", "MARSIS"):
        count = footprints.get("by_instrument", {}).get(instrument, 0)
        add(instrument.lower(), f"Orbital · {instrument}",
            "Published site catalog + product footprints" if instrument in ("CRISM", "OMEGA") else "Product footprints + source access",
            f"{count:,} imported regional product footprints" +
            (f"; shared hydrated-site catalog ({hydrated.get('count', 0):,} entries)" if instrument in ("CRISM", "OMEGA") else ""),
            "Published site classifications and metadata; full spectral cubes, thermal values and radar echoes are accessed at the original archive.",
            "A product footprint describes observation coverage. It is not a compositional, temperature, ice or groundwater detection.",
            "orbital.html", "https://ode.rsl.wustl.edu/mars/")
    geology = [x for x in layers if x["kind"] == "geology_raster"]
    add("geology", "Published regional and global geology", "Published interpretation layers",
        f"Jezero polygons and mapped traces, Glen Torridon raster, Utopia units" +
        (f"; {len(geology)} global map raster" if geology else ""),
        "Original mapping-unit interpretations retain their publication scale and date.",
        "A mapped unit beneath a rover proxy is regional context; it does not establish the sampled target's lithology.",
        "orbital.html" if geology else "./", "https://pubs.usgs.gov/sim/3292/")
    pages = ["index.html", "fusion.html", "gale-fusion.html", "rover-sensors.html", "orbital.html", "archive.html", "coverage.html", "open-geology.html"]
    for name in pages:
        assert (GIS / name).is_file(), f"Missing workspace: {name}"
    paths = [DIST / "data/chemcam.json", DIST / "data/supercam.json", DIST / "data/spectroscopy.json",
             GIS / "fusion-data.json", GIS / "gale-fusion.json", GIS / "rover-sensors.json",
             GIS / "open-geology.json", GIS / "orbital-manifest.json", GIS / "archive-data/apxs/manifest.json",
             GIS / "archive-data/chemin/manifest.json"]
    return {
        "schema": 1, "version": "2.0", "implementation_complete": True,
        "scope": "Integrated, source-linked workspaces for the requested instrument suite, with local quantitative products, published evidence, orbital grids and regional product metadata. This is not a mirror of every full-resolution instrument archive.",
        "deployment_note": "Deployment is verified independently through GitHub Actions and live-site checks; this file alone is not proof of deployment.",
        "coverage": coverage,
        "summary": {"workspaces": len(pages), "coverage_entries": len(coverage),
                    "science_libs_records": c["science_point_count"] + s["science_points"],
                    "evidence_records": len(fusion["records"]), "gale_context_sols": len(gale["sols"]),
                    "additional_rover_products": sum(g["imported_products"] for g in groups.values()),
                    "orbital_numeric_layers": len(numeric)},
        "source_snapshot_sha256": {str(p.relative_to(DIST)): digest(p) for p in paths},
        "pages": pages,
    }


if __name__ == "__main__":
    result = build()
    if "--verify" in sys.argv:
        assert read(OUT) == result, "Coverage ledger differs from imported data"
    else:
        temp = OUT.with_suffix(".tmp")
        temp.write_text(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
        temp.replace(OUT)
    print("Multisensor coverage:", result["summary"])
