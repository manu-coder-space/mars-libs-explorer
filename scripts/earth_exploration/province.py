"""Build the searchable Ontario Mineral Inventory and an offline province outline."""
import concurrent.futures
import gzip
import json
import time
from datetime import date
from urllib.request import urlopen
from build import OUT, request

def batch(ids):
    for attempt in range(4):
        try:
            response = request(46,objectIds=','.join(map(str,ids)),outSR=4326,
                               outFields='OBJECTID,MDI_IDENT,NAME,PRIMARY_COMMODITIES,STATUS,RGP_DISTRICT',f='geojson')
            rows=response['features']
            if {r['properties']['OBJECTID'] for r in rows} != set(ids):
                raise ValueError('Incomplete inventory batch')
            return rows
        except Exception:
            if attempt==3: raise
            time.sleep(2**attempt)

if __name__=='__main__':
    ids=sorted(set(request(46,where='1=1',returnIdsOnly='true',f='json')['objectIds']))
    rows=[]
    with concurrent.futures.ThreadPoolExecutor(7) as pool:
        for group in pool.map(batch,[ids[i:i+150] for i in range(0,len(ids),150)]):
            for f in group:
                p=f['properties']; coords=(f.get('geometry') or {}).get('coordinates')
                rows.append([p['MDI_IDENT'],p['NAME'],p['PRIMARY_COMMODITIES'],p['STATUS'],p['RGP_DISTRICT'],*([round(float(c),5) for c in coords[:2]] if coords else [None,None])])
    link='https://raw.githubusercontent.com/codeforgermany/click_that_hood/main/public/data/canada.geojson'
    with urlopen(link,timeout=40) as response:
        provinces=json.load(response)['features']
    ontario=next(f for f in provinces if 'Ontario' in f['properties'].values())
    data={'date':str(date.today()),'outlineSource':link,'outline':ontario['geometry'],'rows':rows}
    target=OUT.with_name('ontario.json.gz');temp=target.with_suffix('.tmp')
    temp.write_bytes(gzip.compress(json.dumps(data,separators=(',',':')).encode(),mtime=0));temp.replace(target)
    print(len(rows),target.stat().st_size)
