'use strict';
(() => {
  const $ = id => document.getElementById(id), cache = new Map();
  const colors = [[37,60,117],[30,141,146],[143,202,133],[248,213,108],[238,113,63]];
  const regionViews = {global:[-180,-90,180,90],jezero:[62.44,10.94,92.44,25.94],gale:[122.4,-12.1,152.4,2.9],utopia:[94.925,17.566,124.925,32.566]};
  const regions = [{name:'Jezero',lon:77.44,lat:18.44},{name:'Gale',lon:137.4,lat:-4.6},{name:'Utopia',lon:109.925,lat:25.066}];
  const state = {manifest:null,layer:null,grid:null,view:regionViews.global.slice(),lon:77.44,lat:18.44,features:[],hydrated:[],products:[],selected:null,geoImage:null};
  const esc = x => String(x ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt = v => v === null || v === undefined || !Number.isFinite(Number(v)) ? 'Not reported' : Number(v).toPrecision(6).replace(/\.?0+$/,'').replace(/\.$/,'');
  const nice = v => Number(v).toLocaleString(undefined,{maximumSignificantDigits:6});
  const signedLon = v => ((v+180)%360+360)%360-180;
  const href = s => /^https?:\/\//i.test(s || '') ? String(s) : '#';
  const download = (name,obj,type='application/json') => {const b=new Blob([typeof obj==='string'?obj:JSON.stringify(obj,null,2)],{type}),u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
  async function checkedFile(spec) {
    const r=await fetch(spec.file); if(!r.ok)throw Error(`Cannot load ${spec.file}: HTTP ${r.status}`);
    const b=await r.arrayBuffer();
    if(spec.sha256){if(!crypto.subtle)throw Error('Secure context is required for archive integrity checking.');const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');if(digest!==spec.sha256)throw Error(`Integrity mismatch: ${spec.file}`);}
    return b;
  }
  async function gridFor(layer) {
    if(layer.kind!=='numeric_grid')return null;
    if(cache.has(layer.id))return cache.get(layer.id);
    const pending=(async()=>{const b=await checkedFile(layer);let d;
      if(layer.encoding==='float32-little-endian'){const v=new DataView(b),values=new Array(b.byteLength/4);for(let i=0;i<values.length;i++)values[i]=v.getFloat32(i*4,true);d={values};}
      else d=JSON.parse(new TextDecoder().decode(b));
      if(d.values.length!==layer.width*layer.height)throw Error('Unexpected grid size');return d;})();
    cache.set(layer.id,pending);try{return await pending;}catch(e){cache.delete(layer.id);throw e;}
  }
  function sample(layer,grid,lon,lat) {
    if(!grid)return null;
    const [w,s,e,n]=layer.bounds;let xlon=layer.bounds[0]===0?((lon%360)+360)%360:signedLon(lon);
    const col=Math.min(layer.width-1,Math.max(0,Math.floor((xlon-w)/(e-w)*layer.width)));
    const row=Math.min(layer.height-1,Math.max(0,Math.floor((n-lat)/(n-s)*layer.height)));
    const index=row*layer.width+col,raw=grid.values[index];
    const value=raw===null || raw===layer.null_value || !Number.isFinite(raw)?null:raw;
    const cellW=w+col*(e-w)/layer.width,cellN=n-row*(n-s)/layer.height;
    return {layer_id:layer.id,value,units:layer.units,coordinate_convention:layer.coordinate_convention,registration:layer.registration??null,row:row+1,column:col+1,cell_bounds:[cellW,cellN-(n-s)/layer.height,cellW+(e-w)/layer.width,cellN],sigma:grid.sigma?.[index]??null,sigma_with_correction_factors:grid.sigma_with_correction_factors?.[index]??null,source_url:layer.source_url,source_band:layer.source_band??null};
  }
  function color(v,min,max) {
    const t=Math.max(0,Math.min(1,(v-min)/(max-min||1)))*(colors.length-1),i=Math.min(colors.length-2,Math.floor(t)),f=t-i;
    return colors[i].map((x,j)=>Math.round(x*(1-f)+colors[i+1][j]*f));
  }
  function pixel(lon,lat) {const v=state.view;let l=signedLon(lon);while(l<v[0])l+=360;while(l>v[2]&&l-360>=v[0])l-=360;return[(l-v[0])/(v[2]-v[0])*1000,(v[3]-lat)/(v[3]-v[1])*500];}
  function drawGeometry(ctx,g) {
    const line = (points,close=false) => {if(!points.length)return;ctx.beginPath();let prior=null;for(const a of points){const p=pixel(a[0],a[1]);if(!prior||Math.abs(p[0]-prior[0])>700)ctx.moveTo(...p);else ctx.lineTo(...p);prior=p;}if(close)ctx.closePath();ctx.stroke();};
    if(g.type==='LineString')line(g.coordinates);
    else if(g.type==='MultiLineString')g.coordinates.forEach(a=>line(a));
    else if(g.type==='Polygon')g.coordinates.forEach(a=>line(a,true));
    else if(g.type==='MultiPolygon')g.coordinates.forEach(poly=>poly.forEach(a=>line(a,true)));
  }
  function draw() {
    if(!state.layer)return;
    const c=$('map'),ctx=c.getContext('2d'),layer=state.layer,v=state.view;
    ctx.fillStyle='#081019';ctx.fillRect(0,0,1000,500);
    if(state.geoImage && ($('geology').checked||layer.kind==='geology_raster')){
      // The current viewport stays within -180..180, so source raster has no seam wrap.
      ctx.drawImage(state.geoImage,(v[0]+180)/360*1440,(90-v[3])/180*720,(v[2]-v[0])/360*1440,(v[3]-v[1])/180*720,0,0,1000,500);
    }
    if(state.grid){
      const raster=ctx.createImageData(1000,500),data=raster.data;
      for(let y=0;y<500;y++)for(let x=0;x<1000;x++){
        const lat=v[3]-(y+.5)/500*(v[3]-v[1]),lon=v[0]+(x+.5)/1000*(v[2]-v[0]);
        const z=sample(layer,state.grid,lon,lat);if(z.value===null)continue;
        const rgb=color(z.value,layer.minimum,layer.maximum),i=(y*1000+x)*4;data[i]=rgb[0];data[i+1]=rgb[1];data[i+2]=rgb[2];data[i+3]=$('geology').checked?190:255;
      }
      const tmp=document.createElement('canvas');tmp.width=1000;tmp.height=500;tmp.getContext('2d').putImageData(raster,0,0);ctx.drawImage(tmp,0,0);
    }
    ctx.save();ctx.beginPath();ctx.rect(0,0,1000,500);ctx.clip();
    const step=v[2]-v[0]>100?30:v[2]-v[0]>20?5:1;
    ctx.strokeStyle='rgba(220,235,250,.17)';ctx.lineWidth=1;
    for(let lon=Math.ceil(v[0]/step)*step;lon<=v[2];lon+=step){let x=pixel(lon,0)[0];ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,500);ctx.stroke();}
    for(let lat=Math.ceil(v[1]/step)*step;lat<=v[3];lat+=step){let y=pixel(0,lat)[1];ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(1000,y);ctx.stroke();}
    if($('hydrated').checked){ctx.fillStyle='#e3a2ff';for(const f of state.hydrated){const p=pixel(...f.geometry.coordinates);ctx.beginPath();ctx.arc(...p,v[2]-v[0]>100?2.4:4,0,Math.PI*2);ctx.fill();}}
    if($('footprints').checked){ctx.strokeStyle='#d9f5ff99';ctx.lineWidth=1.4;state.products.forEach(f=>drawGeometry(ctx,f.geometry));}
    if(state.selected){ctx.strokeStyle='#fff';ctx.lineWidth=3;drawGeometry(ctx,state.selected.geometry);}
    ctx.font='600 14px system-ui';
    for(const r of regions){const [x,y]=pixel(r.lon,r.lat);ctx.fillStyle='#fff';ctx.strokeStyle='#102030';ctx.lineWidth=3;ctx.beginPath();ctx.arc(x,y,5,0,Math.PI*2);ctx.stroke();ctx.fill();ctx.strokeText(r.name,x+10,y-8);ctx.fillText(r.name,x+10,y-8);}
    const [x,y]=pixel(state.lon,state.lat);ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(x-10,y);ctx.lineTo(x+10,y);ctx.moveTo(x,y-10);ctx.lineTo(x,y+10);ctx.stroke();
    ctx.restore();$('extent').textContent=`${nice(v[0])}° to ${nice(v[2])}° E · ${nice(v[1])}° to ${nice(v[3])}° N`;
  }
  function inspect() {
    const l=state.layer,z=sample(l,state.grid,state.lon,state.lat);$('lon').value=Number(state.lon.toFixed(6));$('lat').value=Number(state.lat.toFixed(6));
    if(!z){$('cell').innerHTML=`<strong>${nice(state.lon)}° E, ${nice(state.lat)}° N</strong><p>The global geological map is a published raster interpretation. Use the original map and legend to identify a unit; no unit is assigned automatically here.</p>`;return;}
    const value=z.value===null?'No valid source value':`${nice(z.value)} <small>${esc(l.units)}</small>`;
    $('cell').innerHTML=`<span>${nice(state.lon)}° E, ${nice(state.lat)}° N</span><strong class="value">${value}</strong><dl><dt>Source cell</dt><dd>Row ${z.row}, column ${z.column} · ${l.grid_degrees}° grid</dd><dt>Cell extent</dt><dd>${z.cell_bounds.map(nice).join(', ')} [west, south, east, north]</dd>${l.instrument==='GRS'?`<dt>Reported sigma</dt><dd>${z.sigma===null?'Not reported':nice(z.sigma)+' '+esc(l.units)}</dd><dt>Sigma incl. correction factors</dt><dd>${z.sigma_with_correction_factors===null?'Not reported':nice(z.sigma_with_correction_factors)+' '+esc(l.units)}</dd>`:''}<dt>Coordinate convention</dt><dd>${esc(l.coordinate_convention)}</dd></dl><p class="small">${l.instrument==='TES'?'The model RMS is separate from the mineral fraction. A fraction of 0 means the model reported zero; an empty bin reports no value.':'Original negative estimates and missing errors are retained.'} This source cell is regional context around the coordinate.</p>`;
  }
  async function chooseLayer() {
    const id=$('layer').value;const l=state.manifest.layers.find(x=>x.id===id);$('layer').disabled=true;
    try{const g=await gridFor(l);state.layer=l;state.grid=g;
      $('legend').innerHTML=l.kind==='numeric_grid'?`<strong>${esc(l.name)} · ${esc(l.units)}</strong><div class="gradient"></div><div class="legend-values"><span>${nice(l.minimum)}</span><span>Source range · empty cells transparent</span><span>${nice(l.maximum)}</span></div>`:`<strong>USGS SIM 3292 · interpreted geological units</strong><p class="small">Published colors; see the geological legend and original map.</p>`;
      $('layer-note').textContent=l.note;
      $('source').innerHTML=`<h3>${esc(l.instrument)} · ${esc(l.name)}</h3><p>${esc(l.coordinate_convention)}</p><p><a href="${esc(href(l.source_url))}" target="_blank" rel="noopener">Original source</a> · <a href="${esc(href(l.reference))}" target="_blank" rel="noopener">Publication</a>${l.label_url?` · <a href="${esc(href(l.label_url))}" target="_blank" rel="noopener">PDS label</a>`:''}</p><p class="small">${l.valid_count?nice(l.valid_count)+' valid source cells. ':''}${l.source_band?'Native ISIS band '+l.source_band+'. ':''}Local file SHA-256 checked before display.</p>`;
      $('export-grid').disabled=l.kind!=='numeric_grid';$('comparison').replaceChildren();draw();inspect();
    }catch(e){showError(e);}finally{$('layer').disabled=false;}
  }
  function showError(e){$('status').textContent=e.message||String(e);$('status').classList.add('error');console.error(e);}
  function updateCatalog() {
    const region=$('region').value,inst=$('instrument').value,q=$('search').value.trim().toLowerCase();
    state.products=state.features.filter(f=>(region==='global'||f.properties.region===region)&&(inst==='all'||f.properties.iid===inst)&&(!q||[f.properties.pdsid,f.properties.Description,f.properties.Product_title].join(' ').toLowerCase().includes(q)));
    $('catalog-note').textContent=`${state.products.length} footprint records displayed. Up to 25 source products were retained per region and instrument; this is a pinned sample, not the complete archive. Original full tracks or polygons are drawn. Select a regional view to see local coverage.`;
    $('products').innerHTML=state.products.length?state.products.map(f=>{const p=f.properties;return `<tr class="${state.selected?.id===f.id?'selected':''}"><td>${esc(p.iid)}</td><td>${esc(p.region)}</td><td><button type="button" data-product="${esc(f.id)}">${esc(p.pdsid)}</button></td><td>${esc((p.Observation_time||'Not reported').replace('T',' '))}</td><td>${esc(p.pt)}</td></tr>`;}).join(''):'<tr><td colspan="5">No products in this pinned sample for the selected filters. This is not a mineral-absence result.</td></tr>';
    draw();
  }
  function selectProduct(id) {
    const f=state.features.find(x=>x.id===id);if(!f)return;state.selected=f;const p=f.properties;
    const allowed=p.files.filter(x=>/https?:\/\//.test(x.url));
    $('product-detail').innerHTML=`<h3>${esc(p.iid)} · ${esc(p.pdsid)}</h3><p><span class="badge">Coverage footprint</span> ${esc(p.interpretation)}</p><p>${esc(p.Description||p.Product_title||'')}</p><dl><dt>Archive product type</dt><dd>${esc(p.pt)}</dd><dt>Archive / product</dt><dd>${esc(p.Data_Set_Id)}${p.Product_lid?' · '+esc(p.Product_lid):''}</dd><dt>Footprint provenance</dt><dd>${esc(p.Footprint_souce||'ODE archive footprint')}</dd><dt>Acquired UTC</dt><dd>${esc(p.Observation_time||'Not reported')}</dd></dl><p><a target="_blank" rel="noopener" href="${esc(href(p.ProductURL))}">Open archive product</a> · <a target="_blank" rel="noopener" href="${esc(href(p.LabelURL))}">Read original label</a></p><details><summary>${allowed.length} original product / browse files, fetched on demand</summary><ul class="file-list">${allowed.map(x=>`<li><a href="${esc(href(x.url))}" target="_blank" rel="noopener">${esc(x.name)}</a> · ${esc(x.description||x.type)}${x.kilobytes_reported?' · '+esc(x.kilobytes_reported)+' kB (archive reported)':''}</li>`).join('')}</ul></details>`;
    updateCatalog();
  }
  function centerView() {const key=$('region').value;state.view=regionViews[key].slice();if(key!=='global'){state.lon=(state.view[0]+state.view[2])/2;state.lat=(state.view[1]+state.view[3])/2;}state.selected=null;updateCatalog();inspect();}
  function zoom(factor) {const v=state.view,cx=(v[0]+v[2])/2,cy=(v[1]+v[3])/2,w=Math.max(2,Math.min(360,(v[2]-v[0])*factor)),h=w/2;const left=Math.max(-180,Math.min(180-w,cx-w/2)),bottom=Math.max(-90,Math.min(90-h,cy-h/2));state.view=[left,bottom,left+w,bottom+h];draw();}
  async function compare() {
    const b=$('compare');b.disabled=true;const lon=state.lon,lat=state.lat;
    try{const rows=await Promise.all(state.manifest.layers.filter(l=>l.kind==='numeric_grid').map(async l=>({layer:l,sample:sample(l,await gridFor(l),lon,lat)})));
      state.comparison={longitude:lon,latitude:lat,values:rows.map(x=>x.sample)};
      $('comparison').innerHTML=`<p class="small">Separate source cells containing ${nice(lon)}° E, ${nice(lat)}° N. Values retain each instrument's units and spatial support; no common concentration is calculated.</p><table><thead><tr><th>Instrument / layer</th><th>Value</th><th>Units</th><th>Grid</th></tr></thead><tbody>${rows.map(({layer:l,sample:z})=>`<tr><td>${esc(l.instrument)} · ${esc(l.name)}</td><td>${z.value===null?'No source value':nice(z.value)}</td><td>${esc(l.units)}</td><td>${l.grid_degrees}°</td></tr>`).join('')}</tbody></table>`;
    }catch(e){showError(e);}finally{b.disabled=false;}
  }
  function exportGrid() {
    const l=state.layer,g=state.grid;if(!g)return;const rows=['longitude_east_deg,latitude_source_deg,value,units,sigma,sigma_with_correction_factors,source_row,source_column,source_url,planet,coordinate_registration'];
    const quote=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
    for(let row=0;row<l.height;row++)for(let col=0;col<l.width;col++){
      const lon=l.bounds[0]+(col+.5)*(l.bounds[2]-l.bounds[0])/l.width,lat=l.bounds[3]-(row+.5)*(l.bounds[3]-l.bounds[1])/l.height,z=sample(l,g,lon,lat);
      rows.push([lon,lat,z.value,l.units,z.sigma,z.sigma_with_correction_factors,row+1,col+1,l.source_url,'Mars',l.registration?.status||'archived_bin_centers_latitude_convention_unreported'].map(quote).join(','));}
    download('Mar-to-gis-'+l.id+'.csv',rows.join('\r\n'),'text/csv;charset=utf-8');
  }
  async function init(){
    try{const r=await fetch('orbital-manifest.json');if(!r.ok)throw Error(`Manifest HTTP ${r.status}`);const m=await r.json();state.manifest=m;
      $('layer').innerHTML=['TES','GRS','USGS'].map(inst=>`<optgroup label="${inst}">${m.layers.filter(l=>l.instrument===inst).map(l=>`<option value="${esc(l.id)}"${l.id==='tes-olivine'?' selected':''}>${esc(l.name)}${l.grid_degrees?' · '+l.grid_degrees+'°':''}</option>`).join('')}</optgroup>`).join('');
      const [fp,hy]=await Promise.all([checkedFile(m.footprints),checkedFile(m.hydrated_sites)]);state.features=JSON.parse(new TextDecoder().decode(fp)).features;state.hydrated=JSON.parse(new TextDecoder().decode(hy)).features;
      const gl=m.layers.find(l=>l.kind==='geology_raster'),gb=await checkedFile(gl);const gu=URL.createObjectURL(new Blob([gb],{type:'image/png'}));state.geoImage=new Image();await new Promise((ok,no)=>{state.geoImage.onload=ok;state.geoImage.onerror=no;state.geoImage.src=gu;});URL.revokeObjectURL(gu);
      $('geology-legend').innerHTML=gl.legend.map(x=>`<div class="legend-item"><span class="swatch" style="background:rgb(${x.color.slice(0,3).join(',')})"></span><span>${esc(x.name)}</span></div>`).join('');
      $('coverage').innerHTML=`<p><strong>13 TES model components</strong> · <strong>6 GRS elemental grids</strong> · global geological raster.</p><p><strong>${nice(m.hydrated_sites.count)} hydrated-site rows</strong> from the published OMEGA/CRISM catalog. <a href="${esc(m.hydrated_sites.file)}" download>Download Mars points</a>.</p><p>${Object.entries(m.footprints.by_instrument).map(([k,n])=>`${esc(k)}: <strong>${n}</strong> footprints`).join('<br>')}</p>`;
      updateCatalog();await chooseLayer();$('status').textContent=`19 numeric layers · ${m.footprints.count} product footprints · ${nice(m.hydrated_sites.count)} hydrated sites. Selected data files checked against SHA-256.`;
      window.MarToGISOrbital={version:'1.0.0',getSummary:()=>({layers:m.layers.length,numeric_layers:19,footprints:state.features.length,hydrated_sites:state.hydrated.length}),sample:(id,lon,lat)=>{const l=m.layers.find(x=>x.id===id);return gridFor(l).then(g=>sample(l,g,lon,lat));}};
    }catch(e){showError(e);}
  }
  $('layer').addEventListener('change',chooseLayer);$('region').addEventListener('change',centerView);$('instrument').addEventListener('change',updateCatalog);$('search').addEventListener('input',updateCatalog);
  ['geology','hydrated','footprints'].forEach(id=>$(id).addEventListener('change',draw));$('zoom-in').addEventListener('click',()=>zoom(.5));$('zoom-out').addEventListener('click',()=>zoom(2));$('reset').addEventListener('click',centerView);
  $('coordinate-form').addEventListener('submit',e=>{e.preventDefault();state.lon=Number($('lon').value);state.lat=Number($('lat').value);if(!Number.isFinite(state.lon)||!Number.isFinite(state.lat)||state.lat < -90||state.lat>90)return;draw();inspect();$('comparison').replaceChildren();state.comparison=null;});
  $('map').addEventListener('click',e=>{const b=$('map').getBoundingClientRect(),v=state.view;state.lon=v[0]+(e.clientX-b.left)/b.width*(v[2]-v[0]);state.lat=v[3]-(e.clientY-b.top)/b.height*(v[3]-v[1]);draw();inspect();$('comparison').replaceChildren();state.comparison=null;});
  $('map').addEventListener('keydown',e=>{const d=state.layer?.grid_degrees||1;if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();if(e.key==='ArrowLeft')state.lon=signedLon(state.lon-d);if(e.key==='ArrowRight')state.lon=signedLon(state.lon+d);if(e.key==='ArrowUp')state.lat=Math.min(90,state.lat+d);if(e.key==='ArrowDown')state.lat=Math.max(-90,state.lat-d);draw();inspect();});
  $('products').addEventListener('click',e=>{const b=e.target.closest('[data-product]');if(b)selectProduct(b.dataset.product);});$('compare').addEventListener('click',compare);$('export-grid').addEventListener('click',exportGrid);
  $('export-point').addEventListener('click',()=>download('Mar-to-gis-orbital-point.json',{schema_version:1,planet:'Mars',longitude_east_deg:state.lon,latitude_deg:state.lat,source_layer:state.layer,source_cell:sample(state.layer,state.grid,state.lon,state.lat),comparison:state.comparison&&state.comparison.longitude===state.lon&&state.comparison.latitude===state.lat?state.comparison:null,note:'Separate orbital source bins. Coordinate conventions are source-specific; no same-rock identity, mineral wt% harmonization, or Earth WGS84 coordinates are implied.'}));
  $('export-footprints').addEventListener('click',()=>download('Mar-to-gis-orbital-footprints.geojson',{type:'FeatureCollection',planetary_crs:'Mars planetocentric latitude, east longitude 0–360; NOT Earth WGS84',scope:state.manifest.footprints.note,features:state.products}));
  init();
})();
