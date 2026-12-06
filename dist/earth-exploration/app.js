'use strict';
const $ = id => document.getElementById(id);
const node = (tag, text) => Object.assign(document.createElement(tag), {textContent:text});
const colors = {'Bedrock':'#b8a294','Assessment footprints':'#81968b','Dikes':'#854b76','Faults':'#aa553e','Drill collars':'#447694','Occurrences':'#d28118'};
const rockColors = {
  'Felsic to intermediate metavolcanic rocks':'#eac594',
  'Mafic to intermediate metavolcanic rocks':'#97b99c',
  'Metasedimentary rocks':'#d6c7a8',
  'Mafic to ultramafic metavolcanic rocks':'#79aa97',
  'Foliated tonalite suite':'#deb2ac',
  'Mafic and ultramafic rocks':'#9dadc3',
  'Coarse clastic metasedimentary rocks':'#d9b18e'
};
for(const [unit,color] of Object.entries({...rockColors,'Other mapped bedrock':'#b8a294'})){
  const label=node('div',unit),chip=node('i','');
  chip.style.background=color;label.prepend(chip);$('lithologies').append(label);
}
$('import-trigger').onkeydown=e=>{
  if(e.key==='Enter'||e.key===' '){e.preventDefault();$('files').click();}
};
const map = L.map('map',{preferCanvas:true,zoomSnap:0.25}).setView([50,-85],5);
map.attributionControl.addAttribution('Ontario Geological Survey');
L.control.scale({imperial:false}).addTo(map);
const groups = [], reports = [], rasters = [];
let globalRecords = [];
let globalLocation = "";
let selected = null, ring, pin, register=[], brief={}, revision=0, snapshot;
const safeURL = value => /^https?:\/\//i.test(value||'') ? value : '';
function link(text, url) {
  if (!safeURL(url)) return node('span',text);
  const a=node('a',text); a.href=url; a.target='_blank'; a.rel='noopener'; return a;
}
function describe(f) {
  const p=f.properties||{};
  return String(p.NAME || p.UNITNAME_P || p.DIKE_TYPE || p.COMPANY_HOLE_IDENT || p.WORK_TYPE || p.FEATURE || p.name || p.target || p.sample_id || p.Sample_ID || p.id || p.OBJECTID || 'Observation');
}
function addLayer(name, features, source, category, visible=true, imported=false) {
  const color=colors[name]||'#168479';
  const layer=L.geoJSON(features,{style:f=>({color:name==='Bedrock'?'#88937f':color,fillColor:name==='Bedrock'?(rockColors[f.properties?.UNITNAME_P]||color):color,weight:f.geometry.type.includes('Polygon')?.7:1.7,fillOpacity:name==='Bedrock'?.82:.05}),
    pointToLayer:(_,ll)=>L.circleMarker(ll,{radius:name==='Drill collars'?2.4:5.5,color:name==='Occurrences'?'#694113':color,fillColor:color,weight:1,fillOpacity:.84}),
    onEachFeature:(f,l)=>l.bindTooltip(node('span',describe(f)))});
  const g={name,features,source,category,layer,imported,active:true};groups.push(g);
  if(visible) layer.addTo(map);
  const wrap=node('label',''); wrap.className='layer';
  const check=document.createElement('input');check.type='checkbox';check.checked=visible;
  const dot=node('span','');dot.className='swatch';dot.style.background=color;
  wrap.append(check,dot,node('span',name),node('small',features.length.toLocaleString()));$('layers').append(wrap);
  g.control=wrap;g.check=check;
  check.onchange=()=>{if(check.checked)layer.addTo(map);else map.removeLayer(layer);};
  return layer;
}
// Local east/north kilometres; unwrap longitude relative to the selected site.
function xy(coord,site){
  return [((coord[0]-site.lng+540)%360-180)*111.195*Math.cos(site.lat*Math.PI/180),(coord[1]-site.lat)*111.195];
}
function segment(a,b){
  const dx=b[0]-a[0],dy=b[1]-a[1],den=dx*dx+dy*dy;
  const t=den?Math.max(0,Math.min(1,-(a[0]*dx+a[1]*dy)/den)):0;
  return Math.hypot(a[0]+t*dx,a[1]+t*dy);
}
function line(coords,site){
  const arr=coords.map(c=>xy(c,site));let km=Infinity,inside=false;
  for(let i=1;i<arr.length;i++){
    const a=arr[i-1],b=arr[i];km=Math.min(km,segment(a,b));
    if((a[1]>0)!==(b[1]>0) && a[0]+(b[0]-a[0])*(-a[1])/(b[1]-a[1])>0)inside=!inside;
  }
  return {km,inside};
}
function distance(g,site){
  const c=g.coordinates;
  switch(g.type){
    case 'Point':return Math.hypot(...xy(c,site));
    case 'LineString':return line(c,site).km;
    case 'Polygon':{const rings=c.map(r=>line(r,site));return rings[0].inside&&!rings.slice(1).some(r=>r.inside)?0:Math.min(...rings.map(r=>r.km));}
    case 'MultiPoint':case 'MultiPolygon':case 'MultiLineString':return c.reduce((m,v)=>Math.min(m,distance({type:g.type.slice(5),coordinates:v},site)),Infinity);
    default:return Infinity;
  }
}
function renderRows(){
  const term=$('search').value.trim().toLowerCase();
  const hits=register.filter(r=>JSON.stringify(r).toLowerCase().includes(term));
  $('count').textContent=hits.length+' matching records · showing '+Math.min(100,hits.length);
  const rows=hits.slice(0,100).map(r=>{const row=document.createElement('tr');
    const label=node('span',r.layer);label.className='record-type';label.style.borderColor=colors[r.layer]||'#168479';row.insertCell().append(label);
    const inspect=node('button',r.name),identifier=node('small',r.id);
    inspect.className='record-open';identifier.className='record-id';inspect.onclick=()=>showRecord(r);row.insertCell().append(inspect,identifier);
    row.insertCell().textContent=r.km.toFixed(2)+' km';row.insertCell().append(link(r.url?'View source':r.source,r.url));return row;});
  $('rows').replaceChildren(...rows);
}
async function interpret(){
  if(!selected)return;
  const rev=++revision,radius=Number($('radius').value);
  $('export').disabled=true;
  $('save-site').disabled=true;
  FieldPanel.loading();
  brief={};register=[];renderRows();
  $('site-facts').replaceChildren();$('distribution').replaceChildren();$('brief').replaceChildren();$('guided').replaceChildren();
  $('site-status').textContent='Retrieving evidence for this location…';
  const coverage=await province.site(selected,radius,rev);
  if(rev!==revision)return;
  $('site-status').textContent=coverage.status;
  $('export').disabled=false;$('save-site').disabled=false;
  $('answer').textContent='';
  if(ring)ring.remove();if(pin)pin.remove();
  ring=L.circle(selected,{radius:radius*1000,color:'#174d41',weight:1,dashArray:'5 5',interactive:false,fill:false}).addTo(map);
  pin=L.circleMarker(selected,{radius:6,color:'#fff',fillColor:'#102f27',fillOpacity:1,weight:2,interactive:false}).addTo(map);
  $('position').textContent=selected.lat.toFixed(5)+'°, '+selected.lng.toFixed(5)+'°';
  const records=[];
  for(const g of groups) for(const [i,f] of g.features.entries()){
    const km=distance(f.geometry,selected);if(km>radius)continue;
    const p=f.properties||{};
    records.push({layer:g.name,category:g.category,id:String(p.MDI_IDENT??p.HOLE_IDENT??p.TECH_ID??p.OBJECTID??p.id??p.sample_id??p.sample_ID??p.Sample_ID??f.id??i+1),
      name:describe(f),km,source:g.source,url:safeURL(p.INFO_LINK)||safeURL(p.source_url)||safeURL(g.source),
      imported:g.imported,geometryType:f.geometry.type,coordinates:f.geometry.type==='Point'?f.geometry.coordinates.slice(0,2):null,attributes:p});
  }
  records.sort((a,b)=>a.km-b.km||a.layer.localeCompare(b.layer));
  const samples=[];
  for(const r of rasters){
    const col=Math.floor((selected.lng-r.origin[0])/r.res[0]),row=Math.floor((selected.lat-r.origin[1])/r.res[1]);
    if(col<0||row<0||col>=r.image.getWidth()||row>=r.image.getHeight())continue;
    try{const v=(await r.image.readRasters({window:[col,row,col+1,row+1],samples:[0]}))[0][0];
      if(Number.isFinite(v)&&v!==r.image.getGDALNoData())samples.push({source:r.name,band:1,value:v});}
    catch(e){samples.push({source:r.name,error:e.message});}
  }
  if(rev!==revision)return;
  register=records;
  const key=selected.lat+','+selected.lng;
  if(globalLocation!==key){globalRecords=[];$('global').replaceChildren();}
  const counts={};for(const r of records)counts[r.layer]=(counts[r.layer]||0)+1;
  const units=[...new Set(records.filter(r=>r.layer==='Bedrock'&&r.km===0).map(r=>r.name))];
  const occurrence=records.find(r=>r.layer==='Occurrences'), fault=records.find(r=>r.layer==='Faults');
  const missing=new Set(coverage.missing||[]);
  const messages=[missing.has('Bedrock')?'Bedrock survey unavailable for this request.':units.length?'Mapped host at site: '+units.join('; '):'No mapped bedrock unit at the selected point.',
    occurrence?'Nearest inventory record: '+occurrence.name+' ('+occurrence.id+'), '+occurrence.km.toFixed(2)+' km; reported commodities: '+(occurrence.attributes.PRIMARY_COMMODITIES||'unspecified')+'.':'No inventory occurrence in the loaded search area.',
    missing.has('Faults')?'Fault survey unavailable for this request.':fault?'Nearest mapped fault: '+fault.km.toFixed(2)+' km (record '+fault.id+').':'No loaded fault inside the radius.',
    ...Object.entries(counts).filter(([n])=>!['Occurrences','Faults','Bedrock'].includes(n)).map(([n,k])=>n+': '+k+' intersecting records.'),
    ...samples.map(s=>s.source+': '+(s.error||s.value+' (band 1)'))];
  brief={coverage,site:{latitude:selected.lat,longitude:selected.lng},radius_km:radius,snapshot:province.date,counts,mapped_units:units,interpretation:messages,
    limitations:'Spatial association only. An occurrence, survey footprint or drill collar alone does not establish grade, continuity or economic viability. Hidden map layers still contribute to analysis.',
    global_geology:globalRecords,raster_samples:samples,project_reports:reports.map(r=>r.name),records};
  for(const layer of groups.filter(g=>!colors[g.name])){
    const nearest=records.find(r=>r.layer===layer.name);
    if(nearest){
      const values=Object.entries(nearest.attributes).filter(([k])=>!['latitude','longitude','lat','lon','id','name','target'].includes(k)).slice(0,7);
      if(values.length)messages.push(layer.category+' · '+nearest.name+' ('+nearest.id+'): '+values.map(([k,v])=>k+' = '+v).join(', ')+'.');
    }
  }
  const facts = [['Mapped bedrock',units.join('; ')||'No unit at point'],
    ['Nearest occurrence',occurrence?occurrence.name+' · '+occurrence.km.toFixed(2)+' km':'None within radius']];
  $('site-facts').replaceChildren(...facts.map(([title,value])=>{
    const el=node('div','');el.append(node('small',title),node('strong',value));return el;
  }));
  const peak=Math.max(1,...Object.values(counts));
  $('distribution').replaceChildren(...Object.entries(counts).sort((a,b)=>b[1]-a[1]).map(([name,n])=>{
    const item=node('div',''),head=node('div',''),track=node('div',''),bar=node('i','');
    item.className='stat';head.append(node('span',name),node('b',n.toLocaleString()));track.className='track';
    bar.style.width=100*n/peak+'%';bar.style.background=colors[name]||'#168479';track.append(bar);item.append(head,track);return item;
  }));
  if(!records.length)$('distribution').textContent='No records within this radius.';
  $('brief').replaceChildren(...messages.map(m=>node('p',m)),node('small',brief.limitations));
  renderRows();
  explain();
  FieldPanel.setSite(brief);
  return brief;
}
function validGeometry(g){
  if(!g||!Array.isArray(g.coordinates))return false;
  const position=c=>Array.isArray(c)&&c.length>=2&&Number.isFinite(c[0])&&Math.abs(c[0])<=180&&Number.isFinite(c[1])&&Math.abs(c[1])<=90;
  const path=c=>Array.isArray(c)&&c.length>=2&&c.every(position);
  const poly=c=>Array.isArray(c)&&c.length>0&&c.every(r=>path(r)&&r.length>=4&&r[0][0]===r.at(-1)[0]&&r[0][1]===r.at(-1)[1]);
  const one={Point:position,LineString:path,Polygon:poly};
  if(one[g.type])return one[g.type](g.coordinates);
  const fn=one[g.type?.slice(5)];return !!fn&&g.type.startsWith('Multi')&&g.coordinates.length>0&&g.coordinates.every(fn);
}
async function importFile(file,category=$('kind').value){
  if(/\.tiff?$/i.test(file.name)){
    const img=await (await GeoTIFF.fromArrayBuffer(await file.arrayBuffer())).getImage();
    const keys=img.getGeoKeys(),origin=img.getOrigin(),res=img.getResolution();
    if(keys.GeographicTypeGeoKey!==4326||keys.ProjectedCSTypeGeoKey||img.getFileDirectory().ModelTransformation||keys.GTRasterTypeGeoKey===2)throw Error('Use a north-up EPSG:4326 pixel-area GeoTIFF.');
    const b=img.getBoundingBox();rasters.push({image:img,name:file.name,origin,res});map.fitBounds([[b[1],b[0]],[b[3],b[2]]],{animate:false});return map.getCenter();
  }
  const text=await file.text();
  if(/\.(txt|md)$/i.test(file.name)){reports.push({name:file.name,text});return;}
  let features;
  if(/\.csv$/i.test(file.name)){
    const parsed=Papa.parse(text,{header:true,skipEmptyLines:'greedy',transformHeader:h=>h.trim()});
    if(parsed.errors.length)throw Error(parsed.errors[0].message);
    features=parsed.data.map((p,i)=>{const lon=p.longitude??p.lon,lat=p.latitude??p.lat;
      if(!lon?.trim()||!lat?.trim())throw Error('Missing longitude or latitude on row '+(i+2));
      return {type:'Feature',id:i+2,geometry:{type:'Point',coordinates:[Number(lon),Number(lat)]},properties:p};});
  }else{const obj=JSON.parse(text);if(obj.crs&&!/CRS84|4326/.test(JSON.stringify(obj.crs)))throw Error('Convert coordinates to WGS84 first.');
    features=obj.type==='FeatureCollection'?obj.features:obj.type==='Feature'?[obj]:[];}
  if(!features?.length||!features.every(f=>f.type==='Feature'&&validGeometry(f.geometry)))throw Error('Expected WGS84 point, line or polygon features.');
  const layer=addLayer(file.name,features,file.name,category,true,true);
  map.fitBounds(layer.getBounds(),{maxZoom:14,animate:false});
  const center=layer.getBounds().getCenter();
  const nearest=features.filter(f=>f.geometry.type==='Point').reduce((best,f)=>{
    const km=distance(f.geometry,center);
    return !best||km<best.km?{km,coordinates:f.geometry.coordinates}:best;
  },null);
  return nearest?L.latLng(nearest.coordinates[1],nearest.coordinates[0]):center;
}
$('files').onchange=async e=>{await provinceReady;let focus;for(const f of e.target.files){try{focus=await importFile(f)||focus;$('imports').append(node('div','Loaded '+f.name));}
  catch(err){$('imports').append(node('div',f.name+' — '+err.message));}}
  e.target.value='';selected=focus||selected||map.getCenter();await interpret();};
$('search').oninput=renderRows;$('radius').onchange=interpret;
$('reset').onclick=()=>{map.fitBounds([[48.44,-81.30],[48.52,-81.16]]);selected={lat:48.48,lng:-81.23};interpret();};
map.on('click',e=>{const ll=e.latlng.wrap();selectSite(ll.lat,ll.lng,map.getZoom()<9?11:null);});
$('export').onclick=()=>{const u=URL.createObjectURL(new Blob([JSON.stringify({...brief,saved_targets:savedSites},null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=u;a.download='earth-site-evidence.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
const province=makeOntarioAtlas({map,groups,addLayer,selectSite,readSelected:()=>selected,currentRevision:()=>revision});
function selectSite(lat,lng,zoom){
  selected={lat,lng};
  if(zoom)map.setView([lat,lng],zoom);
  interpret();
}
$('extent').onclick=()=>province.overview();
$('export').disabled=true;$('save-site').disabled=true;
const provinceReady=province.start().catch(err=>{$('summary').textContent='Province inventory unavailable: '+err.message;});
const marathonSource='https://geochem.nrcan.gc.ca/cdogs/content/svy_ext/svy210215_e.ext.htm';
$('field-example-source').href=marathonSource;
$('field-example-source').target='_blank';
$('field-example-source').rel='noopener';
let exampleLayer;
$('field-example').onclick=async () => {
  const button=$('field-example'), message=$('field-message');
  button.disabled=true;
  try {
    await provinceReady;
    if(!exampleLayer){
      const name='marathon-lake-sediment.csv';
      const response=await fetch('examples/'+name);
      if(!response.ok)throw Error('Could not retrieve the Marathon survey samples.');
      await importFile(new File([await response.blob()],name),'Geochemistry');
      exampleLayer=groups.at(-1);
    }
    selected={lat:48.8,lng:-86.375};
    $('radius').value='3';
    map.fitBounds(L.latLng(selected.lat,selected.lng).toBounds(6500),{animate:false});
    const site=await interpret();
    if(!site)return;
    const hasOtherSamples=groups.some(group=>group!==exampleLayer && group.imported &&
      ['Geochemistry','Field observations'].includes(group.category) &&
      group.features.some(f=>distance(f.geometry,selected)<=3));
    if(hasOtherSamples){
      message.textContent='The Marathon area also contains your imported measurements. Choose the column, unit and threshold for the combined evidence below.';
      return;
    }
    FieldPanel.applyPreset({
      siteName:'Marathon area · lake-sediment zinc',commodity:'Zinc',column:'Zn_ppm',unit:'ppm',threshold:188,
      thresholdBasis:'The Geological Survey of Canada reports 188 ppm as the 75th percentile for zinc across 82 analyses from the Marathon lake-sediment survey (package 435, suite 455, method 2181). This reconnaissance benchmark includes repeat analyses and observations from the selected area.',
      fieldNotes:[
        'Start with the catchment of sample 871050 (296 ppm Zn). Review the original field sheet for sample 871044 (302 ppm Zn): it carries a contamination code, Cp, whose meaning is unresolved. Leave that sample out of the decision until the field history or independent sampling resolves it.',
        'Check inflows, drainage divides and glacial transport directions before choosing follow-up stations. Collect comparable lake sediment using the same size fraction, include duplicates and blanks, and sample reference catchments. Compare the repeat results with regional background before escalating to bedrock work.',
        'For comparison, the highest copper result among these seven samples is 128 ppm, below the published survey 75th percentile of 137 ppm. The immediate follow-up rationale is specific to zinc.'
      ]
    });
  } catch(error) {
    message.textContent='Public example unavailable. '+error.message;
  } finally {button.disabled=false;}
};
if(location.hostname==='127.0.0.1'){
  $('ask').hidden=false;
  $('ask').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;
    const rev=revision;
    try{
      const representatives=Object.keys(brief.counts||{}).flatMap(layer=>register.filter(r=>r.layer===layer).slice(0,3));
      const res=await fetch('/api/earth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:$('question').value,evidence:{...brief,records:representatives},reports:reports.map(r=>({name:r.name,excerpt:r.text.slice(0,2500)})).slice(0,4)})});
      const data=await res.json();if(rev===revision)$('answer').textContent=data.answer||data.error;
    }catch(err){if(rev===revision)$('answer').textContent='Start the local assistant server. '+err.message;}finally{button.disabled=false;}
  };
}

$('locate').onclick=()=>{
  const parts=$('goto').value.split(',').map(x=>x.trim());
  const [lat,lng]=parts.map(Number);
  if(parts.length!==2||parts.some(x=>!x)||!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>85||Math.abs(lng)>180){$('global').textContent='Enter latitude (−85 to 85), then longitude (−180 to 180).';return;}
  selected={lat,lng};map.setView([lat,lng],12);interpret();
};
$('world').onclick=async()=>{
  if(!selected){$('global').textContent='Select a site on the map first.';return;}
  const key=selected.lat+','+selected.lng;
  const url='https://macrostrat.org/api/v2/geologic_units/map?'+new URLSearchParams({lat:selected.lat,lng:selected.lng,format:'json'});
  $('global').textContent='Checking mapped units…';
  try{
    const res=await fetch(url);if(!res.ok)throw Error('HTTP '+res.status);
    const d=await res.json();if(key!==selected.lat+','+selected.lng)return;
    globalLocation=key;globalRecords=d.success.data.map(r=>({map_id:r.map_id,source_id:r.source_id,name:r.name,lithology:r.lith,age:r.best_int_name,scale:r.scale,source:url}));
    $('global').replaceChildren(...globalRecords.map(r=>node('p',r.name+' · '+r.age+' · map '+r.map_id)),link('Macrostrat · CC BY 4.0',url));
    if(!globalRecords.length)$('global').prepend(node('p','No mapped units returned.'));
    await interpret();
  }catch(err){if(key===selected.lat+','+selected.lng)$('global').textContent='Global geology lookup unavailable: '+err.message;}
};

const savedSites=[];
function showTargets(){
  const ordered=savedSites.slice().sort((a,b)=>a.radius-b.radius||($('order').value==='occurrence'?(a.nearest??Infinity)-(b.nearest??Infinity):(a.drills??Infinity)-(b.drills??Infinity)));
  $('targets').replaceChildren(...ordered.map(s=>{
    const tr=document.createElement('tr'),open=node('button',s.name);
    open.onclick=()=>{selected={lat:s.lat,lng:s.lon};$('radius').value=String(s.radius);map.setView([s.lat,s.lon],13);interpret();};
    tr.insertCell().append(open);
    for(const v of [s.radius+' km',s.nearest===null?'No record':s.nearest.toFixed(2)+' km',s.drills??'Unavailable',s.types.join(', ')])tr.insertCell().textContent=v;
    return tr;
  }));
}
$('order').onchange=showTargets;
$('save-site').onclick=()=>{
  if(!brief.site||brief.site.latitude!==selected.lat||brief.site.longitude!==selected.lng)return;
  const name=$('site-name').value.trim()||'Target '+(savedSites.length+1);
  if(savedSites.some(s=>s.name===name)){$('target-status').textContent='Choose a distinct site name.';return;}
  const nearest=register.find(r=>r.layer==='Occurrences');
  savedSites.push({name,lat:selected.lat,lon:selected.lng,radius:brief.radius_km,nearest:nearest?.km??null,occurrence_id:nearest?.id??null,
    drills:brief.coverage?.missing?.includes('Drill collars')||brief.coverage?.outside?null:(brief.counts['Drill collars']||0),types:Object.keys(brief.counts)});
  $('site-name').value='';$('target-status').textContent='Targets grouped by radius. Counts reflect the loaded Ontario inventory; outside coverage they are incomplete.';
  showTargets();
};

const background=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'});
$('basemap').onchange=e=>{if(e.target.checked)background.addTo(map);else background.remove();};
function explain(){
  const out=$('guided'),mode=$('prompt').value;
  if(!brief.site)return;
  if(mode==='host'){
    const evidence=register.filter(r=>r.layer==='Bedrock'&&r.km===0);
    out.textContent=[...evidence.map(r=>r.name+' [OGS '+r.id+']'),...globalRecords.map(r=>r.name+' [Macrostrat '+r.map_id+']')].join('; ')||'No mapped unit at this point in loaded evidence. Try the global geology lookup.';
  }else if(mode==='follow'){
    const occurrence=register.find(r=>r.layer==='Occurrences'),report=register.find(r=>r.layer==='Assessment footprints'),hole=register.find(r=>r.layer==='Drill collars');
    out.textContent=[occurrence?'Check original occurrence '+occurrence.id+' for '+(occurrence.attributes.PRIMARY_COMMODITIES||'reported commodities')+' and its location precision.':'Check the coverage of the occurrence inventory before treating this as an unexplored site.',
      report?'Review assessment '+report.id+' for survey parameters and the measured anomaly, if any.':'Obtain survey coverage and underlying measurement values.',
      hole?'Retrieve the log and assay intervals for drill collar '+hole.id+' before interpreting grade or depth continuity.':'Verify historical drill coverage and plan sampling against a geological hypothesis.'].join(' ');
  }else{
    const uploaded=register.filter(r=>!Object.hasOwn(colors,r.layer));
    out.textContent=uploaded.length+' imported vector records within radius; '+brief.raster_samples.length+' raster samples at the site. '+uploaded.slice(0,3).map(r=>r.source+' ['+r.id+']').join('; ');
  }
}
$('prompt').onchange=explain;
let lastModel;
$('learning').onsubmit=async event=>{
  event.preventDefault();lastModel=null;$('model-download').hidden=true;$('ranking').replaceChildren();
  try{
    const file=$('training-file').files[0];
    const parsed=Papa.parse(await file.text(),{header:true,skipEmptyLines:'greedy',transformHeader:h=>h.trim()});
    if(parsed.errors.length)throw Error(parsed.errors[0].message);
    if(!['id','label','group'].every(k=>parsed.meta.fields.includes(k)))throw Error('Include id, label and group columns.');
    const predictors=$('predictors').value.split(',').map(k=>k.trim()).filter(Boolean);
    const result=trainScreening(parsed.data,predictors);
    result.source=file.name;lastModel=result;
    $('model-status').textContent=result.training_rows+' labelled samples · '+result.groups+' held-out groups · balanced accuracy '+(100*result.balanced_accuracy).toFixed(1)+'% · '+result.ranked.length+' candidates. '+result.method;
    const list=document.createElement('ol');
    for(const r of result.ranked.slice(0,20))list.append(node('li',r.id+' · '+r.group+' · score '+r.score.toFixed(3)));
    $('ranking').append(list);$('model-download').hidden=false;
  }catch(err){$('model-status').textContent=err.message;}
};
$('model-download').onclick=()=>{
  if(!lastModel)return;
  const u=URL.createObjectURL(new Blob([JSON.stringify(lastModel,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=u;a.download='earth-model-validation.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);
};

function showRecord(record){
  $('record-name').textContent=record.name;
  $('record-summary').textContent=record.layer+' · '+record.id+' · '+record.km.toFixed(2)+' km';
  const fields=Object.entries(record.attributes).filter(([k,v])=>v!=null&&String(v).trim()&&k!=='INFO_LINK');
  $('record-attributes').replaceChildren(...fields.flatMap(([k,v])=>[node('dt',k.replaceAll('_',' ')),node('dd',typeof v==='object'?JSON.stringify(v):String(v))]));
  $('record-source').replaceChildren(link(record.url?'Open original source':record.source,record.url));
  $('record-dialog').showModal();
}
