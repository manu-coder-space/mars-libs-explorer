#!/usr/bin/env python3
"""Cross-instrument sol-level context; preserve distinct sample and measurement identities."""
import csv
import hashlib
import json
import math
from pathlib import Path
from collections import defaultdict
from statistics import median
import xml.etree.ElementTree as ET
import sys

DIST=Path(__file__).resolve().parents[1]/"dist"
GIS=DIST/"Mar-to-gis"
ARCH=GIS/"archive-data"
OUT=GIS/"gale-fusion.json"
OXIDES=("SiO2","TiO2","Al2O3","FeOT","MgO","CaO","Na2O","K2O")

def read(p): return json.loads(p.read_text(encoding="utf-8"))
def digest(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def num(v):
    try:
        x=float(v)
        return x if math.isfinite(x) else None
    except (TypeError,ValueError): return None
def sol(v):
    x=num(v)
    return int(x) if x is not None and x>=0 and x.is_integer() else None
def label_text(root,key):
    return [" ".join(e.text.split()) for e in root.iter() if e.tag.rsplit("}",1)[-1]==key and e.text]
def table(p,encoding):
    with p.open(encoding=encoding,newline="") as f:
        return list(csv.DictReader(f))
def stats(points,key):
    v=[p.get("oxides",{}).get(key) for p in points]
    v=[x for x in v if isinstance(x,(int,float)) and math.isfinite(x) and x>=0]
    return {"median":round(median(v),4),"n":len(v)} if v else None

def build():
    apxs,chemin=defaultdict(list),defaultdict(list)
    manifest_hashes={}
    for group in ("apxs","chemin"):
        manifest=ARCH/group/"manifest.json"
        if not manifest.exists(): continue
        manifest_hashes[group]=digest(manifest)
        for product in read(manifest)["products"]:
            if product["mission"]!="Curiosity": continue
            p=ARCH/group/product["file"]
            label=ARCH/group/product["label"]
            assert digest(p)==product["sha256"] and digest(label)==product["label_sha256"]
            root=ET.parse(label).getroot()
            rows=table(p,product.get("encoding","utf-8-sig"))
            if group=="apxs":
                for i,r in enumerate(rows,2):
                    s=sol(r.get("Sol") or r.get("sol"))
                    if s is None: continue
                    oxides={k:num(r.get(("FeO" if k=="FeOT" else k)+"_pct")) for k in OXIDES}
                    errors={k:num(r.get(("FeO" if k=="FeOT" else k)+"_err")) for k in OXIDES}
                    apxs[s].append({"id":product["file"]+":"+str(i),"target":r.get("Target"),"strat_group":r.get("Strat_group_formal") or r.get("Strat_group"),"formation":r.get("Strat_fm") or r.get("Strat_formation"),"member":r.get("Strat_mbr") or r.get("Strat_member"),"quality":r.get("Quality"),"preparation":r.get("Preparation_method") or r.get("Preparation method"),"oxides":oxides,"reported_errors":errors,"source":product["source"],"source_file":product["file"],"source_row":i,"northing_native_m":num(r.get("Northing_m") or r.get("Northing")),"easting_native_m":num(r.get("Easting_m") or r.get("Easting"))})
            else:
                ss={sol(x) for x in label_text(root,"sol_number")}
                ss.discard(None)
                if len(ss)!=1: continue
                s=next(iter(ss))
                desc=max(label_text(root,"description"),key=len,default="")
                minerals=[]
                for i,r in enumerate(rows,2):
                    if r.get("MINERAL"):
                        minerals.append({"mineral":r["MINERAL"],"reported_percent":num(r.get("PERCENT")),"reported_error":num(r.get("ERROR")),"source_row":i})
                chemin[s].append({"id":product["file"],"source":product["source"],"source_file":product["file"],"label_file":product["label"],"description":desc,"minerals":minerals})
    meta_path=DIST/"data/chemcam.json"
    meta=read(meta_path)
    by_sol=defaultdict(list)
    for name in meta["point_files"]:
        for p in read(DIST/name):
            if not p.get("is_calibration") and p.get("sol") in set(apxs)|set(chemin):
                by_sol[p["sol"]].append(p)
    spath=DIST/"data/spectroscopy.json"
    sam=defaultdict(list)
    for e in read(spath)["observations"]:
        if e.get("mission_key")=="chemcam" and e.get("sol") is not None:
            sam[e["sol"]].append({k:e.get(k) for k in ("id","target","method","summary","source_url","category")})
    output=[]
    for s in sorted(set(apxs)|set(chemin)|set(sam)):
        pts=by_sol[s]
        positions={}
        for p in pts:
            loc=p.get("location")
            if loc and loc.get("lat") is not None and loc.get("lon") is not None:
                positions[(loc["lat"],loc["lon"])]=dict(lat=loc["lat"],lon=loc["lon"],kind="ChemCam rover-position proxy")
        output.append({"sol":s,"apxs":apxs[s],"chemin":chemin[s],"sam":sam[s],"chemcam":{"n":len(pts),"ids":[p["id"] for p in pts],"positions":list(positions.values()),"oxides":{k:stats(pts,k) for k in OXIDES}}})
    return {"schema":1,"mission":"Curiosity","association":"Same mission and archived acquisition sol only. No sample equivalence or coordinate conversion assumed. CheMin acquisition sol may differ from collection sol; mineral results retain individual product bases. APXS and LIBS medians are not merged.","manifest_sha256":manifest_hashes,"chemcam_sha256":digest(meta_path),"spectroscopy_sha256":digest(spath),"sols":output}

if __name__=="__main__":
    d=build()
    assert len({r["sol"] for r in d["sols"]})==len(d["sols"])
    for r in d["sols"]:
        assert r["chemcam"]["n"]==len(r["chemcam"]["ids"])
        assert len({p["id"] for p in r["apxs"]})==len(r["apxs"])
    if "--verify" in sys.argv: assert read(OUT)==d
    else:
        t=OUT.with_suffix(".tmp")
        t.write_text(json.dumps(d,ensure_ascii=False,allow_nan=False,separators=(",",":"))+"\n",encoding="utf-8")
        t.replace(OUT)
    print("Gale sol fusion:",len(d["sols"]),"sols;",sum(len(r["apxs"]) for r in d["sols"]),"APXS records;",sum(len(r["chemin"]) for r in d["sols"]),"CheMin products;",sum(bool(r["apxs"] and r["chemcam"]["n"]) for r in d["sols"]),"APXS/LIBS shared sols;",sum(bool(r["chemin"] and r["chemcam"]["n"]) for r in d["sols"]),"XRD/LIBS shared sols.")
