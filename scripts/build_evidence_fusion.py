#!/usr/bin/env python3
"""Build auditable evidence-level fusion, without mixing instrument units."""
from collections import defaultdict
import csv
import hashlib
import json
import math
from pathlib import Path
from statistics import median
import sys

DIST = Path(__file__).resolve().parents[1] / "dist"
OUT = DIST / "Mar-to-gis" / "fusion-data.json"
OXIDES = ("SiO2","TiO2","Al2O3","FeOT","MgO","CaO","Na2O","K2O")
R = 3396190.0

def read(path):
    return json.loads(path.read_text(encoding="utf-8"))

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def distance(a,b):
    lat1,lat2=math.radians(a["lat"]),math.radians(b["lat"])
    dl=math.radians(b["lon"]-a["lon"])
    h=math.sin((lat2-lat1)/2)**2+math.cos(lat1)*math.cos(lat2)*math.sin(dl/2)**2
    return 2*R*math.asin(min(1,math.sqrt(max(0,h))))

def finite(x):
    return isinstance(x,(float,int)) and not isinstance(x,bool) and math.isfinite(x)

def within_ring(x,y,ring):
    inside=False
    for (a,b),(c,d) in zip(ring,ring[1:]):
        if (b>y)!=(d>y) and x<(c-a)*(y-b)/(d-b)+a:
            inside=not inside
    return inside

def unit_codes(lon,lat,features):
    codes=set()
    for f in features:
        g=f["geometry"]
        polygons=[g["coordinates"]] if g["type"]=="Polygon" else g["coordinates"] if g["type"]=="MultiPolygon" else []
        for rings in polygons:
            if rings and within_ring(lon,lat,rings[0]) and not any(within_ring(lon,lat,r) for r in rings[1:]):
                codes.add(f["properties"]["code"])
    return sorted(codes)

def describe(points):
    vals={}
    for oxide in OXIDES:
        v=sorted(p["oxides"].get(oxide) for p in points if finite(p["oxides"].get(oxide)) and p["oxides"][oxide]>=0)
        if v:
            vals[oxide]={"median":round(median(v),4),"n":len(v),"min":v[0],"max":v[-1]}
    return vals

def build():
    spath=DIST/"data/spectroscopy.json"
    sp=read(spath)
    geology=read(DIST/"data/geology/jezero-units.geojson")["features"]
    rows=[]
    versions={}
    by_mission={}
    for mission in ("chemcam","supercam"):
        path=DIST/"data"/(mission+".json")
        meta=read(path)
        versions[mission]={"archive_version":meta["archive_version"],"metadata_sha256":sha(path)}
        points=[]
        for name in meta["point_files"]:
            points.extend(read(DIST/name))
        by_mission[mission]=defaultdict(list)
        for p in points:
            if not p.get("is_calibration") and p.get("location"):
                loc=p["location"]
                if finite(loc.get("lat")) and finite(loc.get("lon")):
                    by_mission[mission][(p.get("site"),p.get("drive"))].append(p)
    for e in sp["observations"]+sp["raman_acquisitions"]:
        mission=e.get("mission_key")
        if mission not in by_mission:
            continue
        loc=e.get("location_provenance") or {}
        key=(loc.get("site"),loc.get("drive"))
        located=finite(e.get("lat")) and finite(e.get("lon"))
        points=by_mission[mission].get(key,[]) if located and None not in key else []
        # Exact site/drive alone is a shared rover position, not the same specimen.
        # Coordinates must agree to within 1 m. A different rover proxy is never joined.
        points=[p for p in points if distance(e,p["location"])<=1.0] if located else []
        sols=set(e.get("sols") or [e.get("sol")])
        same_sol=[p for p in points if p.get("sol") in sols]
        same_sequence=[p for p in same_sol if e.get("sequence") and str(p.get("sequence","")).lower()==str(e["sequence"]).lower()]
        selected=same_sequence or same_sol or points
        relation="same_sol_sequence_rover_proxy" if same_sequence else "same_sol_rover_proxy" if same_sol else "same_rover_proxy_different_sol" if points else "no_verified_match"
        codes=unit_codes(e["lon"],e["lat"],geology) if located and mission=="supercam" else []
        rows.append({
            "id":e["id"],"mission":mission,"target":e.get("target") or e.get("title"),
            "sol":e.get("sol"),"method":e.get("method"),"category":e.get("category"),
            "sol_kind":e.get("sol_kind"),"sols":e.get("sols") or [e.get("sol")],
            "evidence_status":e.get("evidence_status"),"summary":e.get("summary"),
            "minerals":e.get("minerals",[]),"source_url":e.get("source_url"),
            "location_kind":e.get("location_kind"),"lat":e.get("lat"),"lon":e.get("lon"),
            "site":key[0],"drive":key[1],"published_units_at_proxy":codes,
            "relation":relation,"libs_count":len(selected),
            "libs_targets":sorted({str(p.get("target")) for p in selected}),
            "libs_sols":sorted({p["sol"] for p in selected}),"libs_ids":[p["id"] for p in selected],
            "libs_oxides_wt_pct":describe(selected),
            "flagged_libs_records":sum(bool(p.get("quality_flags")) for p in selected)
        })
    return {"schema":1,"reference_radius_m":R,"geology_source":"https://doi.org/10.3133/sim3464",
            "geology_note":"Pre-landing clipped Jezero map, 1:75,000; Gale has no polygon unit join.",
            "spectroscopy_sha256":sha(spath),"archive_versions":versions,
            "note":"Evidence-level association at the same rover site/drive with position agreement <=1 m; matching recorded sol/sequence preferred. The 1 m threshold checks consistency of archived coordinates, not positional accuracy. SAM collection sols and analysis sols retain their original meaning. These associations do not establish target-footprint or specimen equivalence, simultaneity, or independent confirmation. No interpolation is applied.",
            "records":rows}

def verify(data):
    assert data["schema"]==1
    ids=set()
    for r in data["records"]:
        assert r["id"] not in ids
        ids.add(r["id"])
        assert r["libs_count"]==len(r["libs_ids"])==len(set(r["libs_ids"]))
        assert bool(r["libs_count"]) == (r["relation"]!="no_verified_match")
        assert not r["libs_count"] or r["site"] is not None and r["drive"] is not None
        for v in r["libs_oxides_wt_pct"].values():
            assert 0<v["n"]<=r["libs_count"] and v["min"]<=v["median"]+0.0001 and v["median"]<=v["max"]+0.0001
        if r["mission"]!="supercam":
            assert not r["published_units_at_proxy"]

if __name__=="__main__":
    data=build()
    verify(data)
    if "--verify" in sys.argv:
        assert read(OUT)==data
    else:
        temp=OUT.with_suffix(".tmp")
        temp.write_text(json.dumps(data,ensure_ascii=False,separators=(",",":"),allow_nan=False)+"\n",encoding="utf-8")
        temp.replace(OUT)
    print("Fusion records:",len(data["records"]),"with verified rover-position LIBS context:",sum(bool(r["libs_count"]) for r in data["records"]))
