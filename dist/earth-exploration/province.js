'use strict';
function makeOntarioAtlas({map,groups,addLayer,selectSite,readSelected,currentRevision}){
  const el=id=>document.getElementById(id);
  const service='https://ws.lioservices.lrc.gov.on.ca/arcgis2/rest/services/GeologyOntario/GeologyOntario_Map/MapServer';
  const layers={'Bedrock':57,'Quaternary geology':52,'Assessment footprints':50,'Faults':54,'Dikes':56,'Drill collars':47};
  const palette={'Gold':'#ffc04d','Copper':'#ff8b64','Nickel':'#81dfbd','Zinc':'#afabff','Silver':'#dfebf4','Other':'#79a9bc'};
  let inventory=[],date='',cache,abort,overviewLayer,outline;
  const localLayers=new Set(),prefs=new Map();
  const fullBounds=[[41.65,-95.2],[56.9,-74.3]];
  const origin='https://www.geologyontario.mines.gov.on.ca/persistent-linking?mineral-inventory=';
  function family(s){return Object.keys(palette).find(k=>k!=='Other'&&new RegExp('\\b'+k+'\\b','i').test(s||''))||'Other';}
  const zdata=async path=>{
    const res=await fetch(path);
    if(!res.ok)throw Error('Could not read '+path);
    return new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).json();
  };
  function overview(){
    map.invalidateSize();map.fitBounds(outline?outline.getBounds():fullBounds,{padding:[20,20],animate:false});
  }
  function installOverview(){
    const Canvas=L.Layer.extend({
      onAdd(m){this.canvas=L.DomUtil.create('canvas','inventory-map');this.canvas.style.pointerEvents='none';m.getPane('overlayPane').append(this.canvas);m.on('moveend zoomend resize',this.draw,this);this.draw();},
      onRemove(m){m.off('moveend zoomend resize',this.draw,this);this.canvas.remove();},
      draw(){
        const size=map.getSize(),canvas=this.canvas,ratio=Math.min(devicePixelRatio||1,2);
        canvas.width=size.x*ratio;canvas.height=size.y*ratio;canvas.style.width=size.x+'px';canvas.style.height=size.y+'px';
        L.DomUtil.setPosition(canvas,map.containerPointToLayerPoint([0,0]));
        const ctx=canvas.getContext('2d');ctx.scale(ratio,ratio);
        const chosen=el('commodity').value,bounds=map.getBounds().pad(.04),r=map.getZoom()<7?1.4:map.getZoom()<10?2.2:3;
        ctx.globalAlpha=.85;
        for(const item of inventory){
          if(!item.located||chosen&&chosen!==item.family||!bounds.contains([item.lat,item.lon]))continue;
          const p=map.latLngToContainerPoint([item.lat,item.lon]);ctx.fillStyle=palette[item.family];ctx.beginPath();ctx.arc(p.x,p.y,r,0,Math.PI*2);ctx.fill();
        }
      }
    });overviewLayer=new Canvas();overviewLayer.addTo(map);
  }
  function search(){
    const q=el('find-place').value.trim().toLowerCase();const chosen=el('commodity').value;
    const box=el('matches');box.replaceChildren();if(q.length<2)return;
    const hits=inventory.filter(r=>r.located&&(!chosen||r.family===chosen)&&r.search.includes(q));
    for(const r of hits.slice(0,8)){
      const b=document.createElement('button');b.textContent=(r.name||r.id)+' · '+r.district;b.title=r.id;
      b.onclick=()=>{el('find-place').value=r.name||r.id;box.replaceChildren();selectSite(r.lat,r.lon,12);};box.append(b);
    }
    const note=document.createElement('small');note.textContent=hits.length.toLocaleString()+' matches';box.append(note);
  }
  async function start(){
    const data=await zdata('ontario.json.gz');date=data.date;
    inventory=data.rows.map(([id,name,commodity,status,district,lon,lat])=>({id,name,commodity,status,district,lon,lat,
      located:Number.isFinite(lon)&&Number.isFinite(lat),family:family(commodity),search:[id,name,commodity,district].join(' ').toLowerCase()}));
    outline=L.geoJSON(data.outline,{interactive:false,style:{color:'#91b9bb',weight:1.6,fillColor:'#2e515b',fillOpacity:.95}}).addTo(map);
    overview();installOverview();
    const towns=[['Kenora',49.77,-94.49],['Red Lake',51.02,-93.83],['Thunder Bay',48.38,-89.25],['Moosonee',51.27,-80.64],['Timmins',48.48,-81.33],['Sudbury',46.49,-81.01],['Toronto',43.65,-79.38],['Ottawa',45.42,-75.70],['Fort Severn',55.99,-87.64]];
    const places=L.layerGroup(towns.map(([name,lat,lon])=>L.marker([lat,lon],{title:name,icon:L.divIcon({className:'town-label',html:name,iconSize:[82,16],iconAnchor:[0,8]})}).on('click',()=>selectSite(lat,lon,11))));
    const labels=()=>{if(map.getZoom()<=8)places.addTo(map);else places.remove();};
    map.on('zoomend',labels);labels();
    const districts=[...new Set(inventory.map(r=>r.district).filter(Boolean))].sort();
    for(const d of districts)el('district').append(new Option(d,d));
    for(const [k,c] of Object.entries(palette)){
      el('commodity').append(new Option(k,k));
      const span=document.createElement('span'),dot=document.createElement('i');dot.style.background=c;span.append(dot,k);el('commodity-legend').append(span);
    }
    el('district').onchange=()=>{
      const rows=inventory.filter(r=>r.located&&r.district===el('district').value);if(!rows.length)return;
      map.fitBounds(L.latLngBounds(rows.map(r=>[r.lat,r.lon])),{padding:[15,15],maxZoom:10});
    };
    el('find-place').oninput=search;
    el('commodity').onchange=()=>{overviewLayer.draw();search();};
    if(readSelected()) selectSite(readSelected().lat,readSelected().lng);
    el('summary').textContent=inventory.length.toLocaleString()+' Ontario inventory records · '+districts.length+' reporting districts · '+date;
    el('province-total').textContent=inventory.length.toLocaleString();
    el('site-status').textContent='Search an occurrence or click the map for local survey evidence.';
  }
  async function query(id,params,signal){
    const response=await fetch(service+'/'+id+'/query?'+new URLSearchParams(params),{signal});
    if(!response.ok)throw Error('Survey service HTTP '+response.status);
    const d=await response.json();if(d.error)throw Error(d.error.message);return d;
  }
  async function localSurvey(id,box,signal){
    const result=await query(id,{geometry:box.join(','),geometryType:'esriGeometryEnvelope',inSR:4326,spatialRel:'esriSpatialRelIntersects',returnIdsOnly:true,f:'json'},signal);
    if(!Array.isArray(result.objectIds)&&result.objectIds!==null)throw Error('Missing feature IDs');
    const ids=[...new Set(result.objectIds||[])],features=[];
    for(let i=0;i<ids.length;i+=150){
      const batch=ids.slice(i,i+150);
      const res=await query(id,{objectIds:batch.join(','),outFields:'*',outSR:4326,f:'geojson',maxAllowableOffset:.00012},signal);
      const got=new Set(res.features.map(f=>f.properties.OBJECTID));
      if(!batch.every(v=>got.has(v)))throw Error('Incomplete feature batch');
      features.push(...res.features.filter(f=>f.geometry));
    }
    return features;
  }
  function clear(){
    for(const g of localLayers){
      prefs.set(g.name,g.check.checked);map.removeLayer(g.layer);g.control.remove();groups.splice(groups.indexOf(g),1);
    }
    localLayers.clear();
  }
  function add(name,features,source){
    addLayer(name,features,source,name,prefs.get(name)??!['Assessment footprints','Quaternary geology'].includes(name));
    localLayers.add(groups.at(-1));
  }
  async function site(point,r,rev){
    abort?.abort();const controller=new AbortController();abort=controller;
    const dy=r/110.5,dx=dy/Math.max(.05,Math.cos(point.lat*Math.PI/180));
    const box=[point.lng-dx,point.lat-dy,point.lng+dx,point.lat+dy];
    clear();const occurrences=inventory.filter(item=>item.located&&item.lon>=box[0]&&item.lon<=box[2]&&item.lat>=box[1]&&item.lat<=box[3]).map(i=>({
      type:'Feature',geometry:{type:'Point',coordinates:[i.lon,i.lat]},properties:{MDI_IDENT:i.id,NAME:i.name,PRIMARY_COMMODITIES:i.commodity,STATUS:i.status,RGP_DISTRICT:i.district,INFO_LINK:origin+encodeURIComponent(i.id)}}));
    add('Occurrences',occurrences,service+'/46');
    const inside=box[0]>=-81.30&&box[2]<=-81.16&&box[1]>=48.44&&box[3]<=48.52;
    const outside=box[2]<-95.3||box[0]>-74.2||box[3]<41.6||box[1]>57;
    if(outside)return {status:'Outside Ontario survey extent. Imported project evidence remains available.',outside:true};
    const timer=setTimeout(()=>controller.abort(),30000);
    const results=await Promise.allSettled(Object.entries(layers).map(async ([name,id])=>{
      if(inside && name!=='Quaternary geology'){
        try{cache??=zdata('timmins.json.gz');return {name,id,features:(await cache).layers[name].features,cached:true};}catch{cache=null;}
      }
      return {name,id,features:await localSurvey(id,box,controller.signal)};
    }));
    clearTimeout(timer);if(rev!==currentRevision())return {status:'Superseded'};
    const missing=[];
    for(const [idx,result] of results.entries()){
      if(result.status==='fulfilled'){const v=result.value;add(v.name,v.features,service+'/'+v.id);}
      else missing.push(Object.keys(layers)[idx]);
    }
    return {status:missing.length?'Partial coverage. Unavailable: '+missing.join(', ')+'.':'Survey query complete · '+r+' km radius.',missing,
      inventory_date:date,timmins_cache:inside,queried_bounds:box,source:service};
  }
  return {start,overview,site,get date(){return date;}};
}
