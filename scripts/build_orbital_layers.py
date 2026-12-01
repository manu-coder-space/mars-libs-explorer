#!/usr/bin/env python3
"""Pinned, provenance-preserving orbital context. Build once; --verify is offline.

Sources are retained verbatim (gzip transport wrapper only). Numeric TES bands
remain IEEE Float32; GRS decimal table values/errors are kept in JSON. No
interpolation, mineral classification, or cross-instrument averaging is done.
"""
from __future__ import annotations
import argparse, csv, gzip, hashlib, io, json, math, re, struct, urllib.parse, urllib.request
from collections import Counter
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'dist/Mar-to-gis'
DATA=OUT/'data/orbital'
RAW=DATA/'sources'
CACHE=ROOT/'.cache/orbital'
TES='https://tes.mars.asu.edu/mineral_map/'
GRS='https://pds-geosciences.wustl.edu/ody/ody-m-grs-5-elements-v1/odgm_xxxx/'
OMEGA='https://pds-geosciences.wustl.edu/mex/mex-m-omega-5-ddr-global-maps-v1/mexomg_2000/'
GEO='https://trek.nasa.gov/mars/trekarcgis/rest/services/SIM3292_Global_Geology/MapServer'
REGIONS={'jezero':(76.8,18,78,19),'gale':(136.8,-5.5,138,-4),'utopia':(109.3,24.5,110.5,25.7)}
INSTRUMENTS=[('MRO','CRISM','MTRDR'),('MEX','OMEGA','EDR'),('ODY','THEMIS','IRPBT4'),('MRO','SHARAD','USRDRV2'),('MEX','MARSIS','RDRSS')]
TES_BANDS=[('quartz','Quartz'),('k-feldspar','K-feldspar'),('plagioclase','Plagioclase'),('amphibole','Amphibole'),('low-ca-pyroxene','Low-Ca pyroxene'),('high-ca-pyroxene','High-Ca pyroxene'),('olivine','Olivine'),('hematite','Hematite'),('sulfates','Sulfates'),('carbonates','Carbonates'),('sheet-silicates-glass','Sheet silicates / high-Si glass'),('surface-dust','Surface dust'),('rms','Model RMS residual')]
GRS_ELEMENTS={'cl':'Chlorine','fe':'Iron','h2o':'Water-equivalent hydrogen','k':'Potassium','si':'Silicon','th':'Thorium'}
REFRESH=False
SOURCES=[]

def sha(b): return hashlib.sha256(b).hexdigest()
def dump(path,obj):
    b=(json.dumps(obj,ensure_ascii=False,separators=(',',':'),allow_nan=False)+'\n').encode();path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(b);return sha(b)
def source(name,url):
    """No network on ordinary rebuild when a pinned source already exists."""
    p=RAW/(name+'.gz')
    if p.exists() and not REFRESH:b=gzip.decompress(p.read_bytes())
    elif (CACHE/name).exists() and not REFRESH:b=(CACHE/name).read_bytes()
    else:
        req=urllib.request.Request(url,headers={'User-Agent':'Mar-to-gis scientific archive builder/2'})
        with urllib.request.urlopen(req,timeout=45) as r:b=r.read(25_000_001)
        if len(b)>25_000_000:raise ValueError('Source exceeds bounded download: '+url)
    RAW.mkdir(parents=True,exist_ok=True)
    p.write_bytes(gzip.compress(b,mtime=0))
    SOURCES.append({'id':name,'url':url,'file':str(p.relative_to(OUT)),'sha256':sha(b),'stored_sha256':sha(p.read_bytes()),'bytes':len(b),'storage':'gzip wrapper around original source bytes'})
    return b

def numeric_meta(ident,instrument,name,values,width,height,bounds,units,file,encoding,**extra):
    valid=[x for x in values if x is not None and math.isfinite(x) and (instrument!='TES' or x!=-1)]
    if not valid:raise ValueError('Empty quantitative layer '+ident)
    return {'id':ident,'instrument':instrument,'name':name,'kind':'numeric_grid','file':str(file.relative_to(OUT)),'sha256':sha(file.read_bytes()),'encoding':encoding,'width':width,'height':height,'bounds':bounds,'row_order':'north_to_south','column_order':'west_to_east','units':units,'valid_count':len(valid),'null_count':width*height-len(valid),'minimum':min(valid),'maximum':max(valid),**extra}

def tes_layers():
    raw=source('TES_mineral_maps_1_ppd.isis',TES+'TES_mineral_maps_1_ppd.isis')
    header=raw[:1024].decode('ascii')
    assert 'CORE_ITEMS = (360,180,13)' in header and 'CORE_ITEM_TYPE = PC_REAL' in header and '^QUBE = 3' in header
    assert len(raw)==1024+13*360*180*4
    source('TES_mineral_maps_1_ppd.envi.hdr',TES+'TES_mineral_maps_1_ppd.envi.hdr')
    source('tes-products.html','https://tes.mars.asu.edu/products/')
    reference_url='https://ms-mars.mars.asu.edu/TES_Olivine_numeric?SERVICE=WMS&REQUEST=GetMap&FORMAT=image/vicar&WIDTH=360&HEIGHT=180&SRS=EPSG:4326&BBOX=-180,-90,180,90&STYLES=&VERSION=1.1.1&LAYERS=TES_Olivine_numeric'
    source('tes-epsg.vicar',reference_url)
    # Official ASU global-map documentation states simple cylindrical,
    # -180 E to +180 E, +90 N to -90 N, planetocentric. Figure 2 in the
    # publication likewise places longitude 0 at the middle of the map.
    source('tes-olivine-context.html','https://www.mars.asu.edu/data/tes_olivine/')
    layers=[]
    for band,(ident,name) in enumerate(TES_BANDS):
        b=raw[1024+band*259200:1024+(band+1)*259200]
        values=struct.unpack('<64800f',b)
        assert all(math.isfinite(x) for x in values)
        assert all(x==-1 or x>=0 for x in values)
        f=DATA/f'tes-{ident}.f32';f.write_bytes(b)
        layers.append(numeric_meta('tes-'+ident,'TES',name,values,360,180,[-180,-90,180,90],'dimensionless model RMS' if ident=='rms' else 'modeled spectral fraction',f,'float32-little-endian',null_value=-1,grid_degrees=1,source_id='TES_mineral_maps_1_ppd.isis',source_band=band+1,source_url=TES+'TES_mineral_maps_1_ppd.isis',reference='https://doi.org/10.1029/2001JE001510',coordinate_convention='Approximate registered Mars planetocentric latitude / east longitude. The native ISIS header has no geographic origin; -180..180°, north-to-south registration is inferred from ASU global-map context and cross-product comparison, not surveyed control.',registration={'status':'inferred_regional_context','reference_url':reference_url,'comparison':'Same orientation and zero integer-pixel offset best match among horizontal/vertical reflections, 180-degree roll, and shifts of up to two pixels. Correlation 0.49618 with a differently gridded ASU olivine reference is supporting context, not positional accuracy.','cell_centers':'Display convention at half-grid intervals; exact source pixel-center accuracy is unreported.'},note='Published 1 pixel/degree model product with approximate external geographic registration; use for regional context, not exact target-to-cell assignment. Fractions are spectral mixture estimates, not rover-measured mineral wt%. Model residual is not a concentration uncertainty. Source values are retained, including values above 1; no clipping or normalization. Empty bins remain empty.'))
    return layers

def grs_layers():
    source('grs-dataset.cat',GRS+'catalog/dataset.cat')
    ns={'p':'http://pds.nasa.gov/pds4/pds/v1'}
    layers=[]
    for ident,name in GRS_ELEMENTS.items():
        stem=ident+'_5x5'
        tab=source(stem+'.tab',GRS+'data/unsmoothed/5x5/'+stem+'.tab')
        lbl=source(stem+'.xml',GRS+'data/unsmoothed/5x5/'+stem+'.xml')
        source(stem+'.lbl',GRS+'data/unsmoothed/5x5/'+stem+'.lbl')
        r=ET.fromstring(lbl);t=r.find('.//p:File_Area_Observational/p:Table_Character',ns)
        assert t is not None and int(t.findtext('p:records',namespaces=ns))==2592
        assert r.findtext('.//p:File_Area_Observational/p:File/p:file_name',namespaces=ns)==stem+'.tab'
        fields=t.findall('.//p:Field_Character',ns)
        names=[x.findtext('p:name',namespaces=ns) for x in fields]
        assert names==['LATITUDE','LONGITUDE','CONCENTRATION','SIGMA','SIGMA WITH CFS'],names
        # PDS3 labels have historical row-length discrepancies; current PDS4
        # Field_Character locations are used and cross-checked against tokens.
        vals=[None]*2592;errors=[None]*2592;errors_cf=[None]*2592
        seen=set()
        rows=tab.decode('ascii').splitlines()
        assert len(rows)==2592
        for line in rows:
            cells=[]
            for field in fields:
                start=int(field.findtext('p:field_location',namespaces=ns))-1
                length=int(field.findtext('p:field_length',namespaces=ns))
                v=float(line[start:start+length]);special=field.findtext('p:Special_Constants/p:not_applicable_constant',namespaces=ns)
                cells.append(None if special is not None and v==float(special) else v)
            tokens=[float(x) for x in line.split()]
            assert len(tokens)==5
            for cell,token in zip(cells,tokens):assert cell is None or cell==token
            lat,lon,v,err,ecf=cells
            assert -90<lat<90 and 0<lon<360
            x=round((lon-2.5)/5);y=round((87.5-lat)/5);i=y*72+x
            assert i not in seen;seen.add(i)
            vals[i],errors[i],errors_cf[i]=v,err,ecf
        f=DATA/f'grs-{ident}.json';dump(f,{'values':vals,'sigma':errors,'sigma_with_correction_factors':errors_cf})
        layers.append(numeric_meta('grs-'+ident,'GRS',name,vals,72,36,[0,-90,360,90],'wt% (element)' if ident!='h2o' else 'wt% H₂O equivalent',f,'json',null_value=None,grid_degrees=5,source_id=stem+'.tab',source_url=GRS+'data/unsmoothed/5x5/'+stem+'.tab',label_url=GRS+'data/unsmoothed/5x5/'+stem+'.xml',reference='https://doi.org/10.1029/2007JE002887',coordinate_convention='Archived Mars latitude/longitude bin centers; east longitude. Latitude convention is not stated in these table labels.',note='Unsmoothed 5° source bins, not a 5° instrument footprint. Negative background-subtracted estimates are preserved. Sigma and sigma including correction-factor errors are separate archived columns; null error is not zero. H₂O is water-equivalent hydrogen, not proof of ice. Elemental Fe is not LIBS FeOT. Data acquired 2002-06-04 through 2005-04-03.'))
    return layers

def wkt_geometry(s):
    """Parse only the simple ODE WKT geometry types, preserving coordinates."""
    kind=s.split('(',1)[0].strip().upper()
    kinds={'POLYGON':'Polygon','MULTIPOLYGON':'MultiPolygon','LINESTRING':'LineString','MULTILINESTRING':'MultiLineString','POINT':'Point','MULTIPOINT':'MultiPoint'}
    if kind not in kinds:return None
    tokens=re.findall(r'\(|\)|,|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?',s[s.index('('):]);it=iter(tokens)
    def parse():
        out=[];pair=[]
        for tok in it:
            if tok=='(':
                out.append(parse())
            elif tok in [',',')']:
                if pair:
                    assert len(pair)==2
                    assert math.isfinite(pair[0]) and math.isfinite(pair[1]) and -90<=pair[1]<=90
                    out.append(pair);pair=[]
                if tok==')':return out
            else:pair.append(float(tok))
        raise ValueError('Truncated WKT')
    assert next(it)=='(';coords=parse()
    if kind=='POINT':coords=coords[0]
    if kind=='MULTIPOINT' and coords and isinstance(coords[0][0],list):coords=[a[0] for a in coords]
    return {'type':kinds[kind],'coordinates':coords}

def ode_layers():
    features=[];queries=[];seen=set()
    for region,(w,s,e,n) in REGIONS.items():
        for ih,iid,pt in INSTRUMENTS:
            args=dict(query='product',target='mars',ihid=ih,iid=iid,pt=pt,westernlon=w,easternlon=e,minlat=s,maxlat=n,results='copmf',output='json',limit=25,loc='f')
            url='https://oderest.rsl.wustl.edu/live2/?'+urllib.parse.urlencode(args)
            raw=source(f'ode-{region}-{iid.lower()}.json',url)
            d=json.loads(raw)['ODEResults'];assert d['Status'].lower()=='success',d
            products=d.get('Products',{})
            products=products.get('Product',[]) if isinstance(products,dict) else []
            if isinstance(products,dict):products=[products]
            queries.append({'region':region,'instrument':iid,'product_type':pt,'url':url,'bounds':[w,s,e,n],'limit':25,'returned_count':len(products),'possibly_truncated':len(products)>=25,'source_date':d.get('QuerySummary',{}).get('Date')})
            for q in products:
                g=wkt_geometry(q.get('Footprint_geometry',''))
                if not g:continue
                key=(region,q['ihid'],q['iid'],q['pt'],q['pdsid'])
                assert key not in seen;seen.add(key)
                pf=q.get('Product_files',{}).get('Product_file',[])
                if isinstance(pf,dict):pf=[pf]
                links=[{'name':x.get('FileName'),'description':x.get('Description',''),'type':x.get('Type'),'url':x['URL'],'kilobytes_reported':x.get('KBytes')} for x in pf if x.get('URL','').startswith(('http://','https://'))]
                props={k:q.get(k) for k in ['pdsid','ihid','iid','pt','Data_Set_Id','Product_lid','Product_version_id','Product_title','Observation_time','Description','LabelURL','ProductURL','Footprint_souce','Map_scale','Map_resolution','ODE_notes'] if q.get(k) is not None}
                props.update({'region':region,'files':links,'evidence_type':'archive_product_footprint','interpretation':'Product coverage only; no mineral abundance or subsurface layer is inferred.'})
                features.append({'type':'Feature','id':'/'.join(key),'geometry':g,'properties':props})
    by=Counter(f['properties']['iid'] for f in features)
    assert set(by)=={i for _,i,_ in INSTRUMENTS} and all(v>0 for v in by.values()),by
    f=DATA/'footprints.geojson';dump(f,{'type':'FeatureCollection','planetary_crs':'Mars planetocentric latitude, east longitude 0–360; NOT Earth WGS84','features':features})
    return {'file':str(f.relative_to(OUT)),'sha256':sha(f.read_bytes()),'count':len(features),'by_instrument':dict(by),'queries':queries,'note':'Pinned regional sample of up to 25 returned products per instrument and region. A footprint shows acquired coverage, not mineral detection. Full original polygons/tracks are retained. Archive files are available on demand; full spectral cubes and radar volumes are not bundled. Zero regional results is not absence of the material.'}

def hydrous():
    b=source('hydrous_sites_geo_map.csv',OMEGA+'data/hydrous/hydrous_sites_geo_map.csv')
    lbl=source('hydrous_sites_geo_map.lbl',OMEGA+'data/hydrous/hydrous_sites_geo_map.lbl').decode('ascii')
    rows=list(csv.reader(io.StringIO(b.decode('ascii'))));assert len(rows)==int(re.search(r'ROWS\s*=\s*(\d+)',lbl).group(1))==1855
    features=[]
    for i,row in enumerate(rows,1):
        assert len(row)==4
        lon,lat=map(float,row[:2]);assert -180<=lon<=180 and -90<=lat<=90
        features.append({'type':'Feature','id':'hydrous-'+str(i),'geometry':{'type':'Point','coordinates':[lon,lat]},'properties':{'source_row':i,'omega_product_ids':row[2],'crism_product_ids':row[3],'evidence_type':'published_hydrated_mineral_site','source_url':OMEGA+'data/hydrous/hydrous_sites_geo_map.csv'}})
    f=DATA/'hydrated-sites.geojson';dump(f,{'type':'FeatureCollection','planetary_crs':'Mars planetocentric latitude, east longitude -180–180; NOT Earth WGS84','features':features})
    return {'file':str(f.relative_to(OUT)),'sha256':sha(f.read_bytes()),'count':len(features),'source_url':OMEGA+'data/hydrous/','publication':'Carter et al. (2013), global hydrated mineral sites; archived product revision 2014-02-24.','note':'Detected-site catalog from OMEGA and CRISM. Rows are retained, including repeated locations. The table does not specify individual mineral species, abundance, detection uncertainty, or survey completeness. No inferred absence between sites.'}

def geology():
    meta=json.loads(source('geology-layer.json',GEO+'/0?f=pjson'))
    assert 'Tanaka' in meta.get('copyrightText','')
    url=GEO+'/export?'+urllib.parse.urlencode(dict(bbox='-180,-90,180,90',bboxSR=104971,imageSR=104971,size='1440,720',format='png32',transparent='false',f='image'))
    b=source('global-geology.png',url)
    assert b.startswith(b'\x89PNG\r\n\x1a\n')
    w,h=struct.unpack('>II',b[16:24]);assert(w,h)==(1440,720)
    f=DATA/'global-geology.png';f.write_bytes(b)
    legend=[{'name':x['label'],'color':x['symbol']['color']} for x in meta['drawingInfo']['renderer']['uniqueValueInfos']]
    return {'id':'global-geology','instrument':'USGS','name':'Global geological map (2014)','kind':'geology_raster','file':str(f.relative_to(OUT)),'sha256':sha(b),'width':w,'height':h,'bounds':[-180,-90,180,90],'units':'published geological interpretation','source_url':GEO,'reference':'https://doi.org/10.3133/sim3292','coordinate_convention':'Mars_2000_Sphere ESRI:104971 requested for service rendering; source service ESRI:104905','legend':legend,'note':'USGS SIM 3292, Tanaka et al. (2014), 1:20,000,000. Raster rendered from the NASA Trek hosted map for global context. Colors denote interpreted map units, not chemistry. Raster display cannot assign a unit automatically to rover targets.'}

def build():
    DATA.mkdir(parents=True,exist_ok=True)
    layers=tes_layers()+grs_layers()+[geology()]
    result={'schema_version':1,'title':'Mar-to-gis orbital context','coordinates':'Mars longitude/latitude, not Earth WGS84. Conventions and grid sizes retained per source.','layers':layers,'footprints':ode_layers(),'hydrated_sites':hydrous(),'sources':SOURCES,'processing':'TES native Float32 bands extracted without resampling; GRS fixed-width fields mapped to their archived cell centers with separate errors; ODE footprints and hydrated sites retain source coordinates. No fusion into a single concentration scale.'}
    dump(OUT/'orbital-manifest.json',result)
    return result

def verify():
    m=json.loads((OUT/'orbital-manifest.json').read_text());assert m['schema_version']==1
    for s in m['sources']:
        b=(OUT/s['file']).read_bytes();assert sha(b)==s['stored_sha256'];raw=gzip.decompress(b);assert sha(raw)==s['sha256'] and len(raw)==s['bytes']
    layers=m['layers'];assert len(layers)==20
    for x in layers:
        b=(OUT/x['file']).read_bytes();assert sha(b)==x['sha256']
        if x['kind']=='numeric_grid':
            v=list(struct.unpack('<'+str(x['width']*x['height'])+'f',b)) if x['encoding']=='float32-little-endian' else json.loads(b)['values']
            assert len(v)==x['width']*x['height']
            valid=[z for z in v if z is not None and z!=x['null_value']]
            assert len(valid)==x['valid_count'] and min(valid)==x['minimum'] and max(valid)==x['maximum']
    for k in ['footprints','hydrated_sites']:
        x=m[k];b=(OUT/x['file']).read_bytes();assert sha(b)==x['sha256'];d=json.loads(b);assert len(d['features'])==x['count']
    # Reproduce source-derived values exactly, not merely check a self-reported hash.
    raw=gzip.decompress((RAW/'TES_mineral_maps_1_ppd.isis.gz').read_bytes())
    for i,x in enumerate(layers[:13]):assert (OUT/x['file']).read_bytes()==raw[1024+i*259200:1024+(i+1)*259200]
    # Independent whitespace-token comparison against each original GRS table.
    for x in layers[13:19]:
        source_bytes=gzip.decompress((RAW/(x['source_id']+'.gz')).read_bytes())
        parsed=json.loads((OUT/x['file']).read_text())
        for raw_line in source_bytes.decode('ascii').splitlines():
            lat,lon,v,sigma,cf=map(float,raw_line.split())
            idx=round((87.5-lat)/5)*72+round((lon-2.5)/5)
            expected=[None if z==9999.999 else z for z in [v,sigma,cf]]
            assert [parsed[k][idx] for k in ['values','sigma','sigma_with_correction_factors']]==expected
    print(json.dumps({'orbital_layers':len(layers),'numeric_layers':19,'footprints':m['footprints']['count'],'footprints_by_instrument':m['footprints']['by_instrument'],'hydrated_sites':m['hydrated_sites']['count'],'source_files':len(m['sources']),'status':'verified'},sort_keys=True))

def main():
    global REFRESH
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--verify',action='store_true');ap.add_argument('--refresh',action='store_true');args=ap.parse_args();REFRESH=args.refresh
    if not args.verify:build()
    verify()
if __name__=='__main__':main()
