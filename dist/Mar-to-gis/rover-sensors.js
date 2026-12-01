"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const state = {index:null,group:null,product:null,table:null,rows:[],page:0,token:0,quantity:0};
  const PAGE = 40;
  const number = n => Number(n).toLocaleString("en-US");
  const cellText = value => value === null || value === undefined || value === "" ? "—" : String(value);
  const escape = value => cellText(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const numeric = n => typeof n === "number" && Number.isFinite(n);
  function status(message, error=false) {$("status").textContent=message;$("status").classList.toggle("error",error);}
  async function fetchJSON(url, hash) {
    const response = await fetch(url); if(!response.ok) throw new Error(`Could not load ${url} (${response.status}).`);
    const bytes = await response.arrayBuffer();
    if(hash) {
      if(!globalThis.crypto?.subtle) throw new Error("A secure browser context is required to verify measurement files.");
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
      if(digest!==hash) throw new Error("Measurement integrity check failed. Reload the page to obtain the current collection index.");
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  function groupChanged() {
    state.group=state.index.groups.find(g=>g.id===$("instrument").value);
    $("group-title").textContent=state.group.title;
    $("basis").textContent=state.group.basis;$("zero-note").textContent=state.group.zero_note;
    $("counts").innerHTML=`<p><strong>${number(state.group.imported_products)} / ${number(state.group.selected_available_products)}</strong>selected products imported</p><p><strong>${number(state.group.measurement_rows)}</strong>observation rows</p>` + (state.group.sol_range?`<p><strong>Sols ${state.group.sol_range.join("–")}</strong>coverage of this collection</p>`:"");
    $("search").value="";filterProducts();
  }
  function filterProducts() {
    const query=$("search").value.toLowerCase().trim();
    const products=state.group.products.filter(p=>[p.title,p.sol,p.target,p.id].join(" ").toLowerCase().includes(query));
    $("product").innerHTML=products.map(p=>{const label=p.target?`Sol ${p.sol} · ${p.target}`:p.sol!==null?`Sol ${p.sol} · ${p.mode||""} ${p.id.split(":").pop()}`:`${p.mission||""} · ${p.title}`;return `<option value="${escape(p.id)}">${escape(label)}</option>`;}).join("");
    $("product").disabled=!products.length;
    if(!products.length){++state.token;state.table=null;$("observation").hidden=true;status("No products match this search.");return;}
    loadProduct();
  }
  async function loadProduct() {
    const token=++state.token;
    state.product=state.group.products.find(p=>p.id===$("product").value);
    const product=state.product;$("observation").hidden=true;$("details").hidden=true;
    status("Loading and checking the selected measurement product…");
    try {
      const table=await fetchJSON(product.json,product.json_sha256);
      if(token!==state.token)return;
      if(table.rows.length!==product.rows||table.id!==product.id)throw new Error("Product metadata does not agree with the collection index.");
      state.table=table;state.page=0;$("row-search").value="";
      $("product-title").textContent=table.title;
      $("product-context").textContent=[product.sol!==null?`Sol ${product.sol}`:null,product.target_type,product.preparation,`PDS version ${product.version}`,`${number(table.measurement_row_count)} observation rows`].filter(Boolean).join(" · ");
      $("source").href=product.source;$("original").href=product.data;$("label").href=product.label;
      $("description").textContent=table.description;
      $("source-description").hidden=!table.description;
      const notes=table.rows.filter((r,i)=>table.row_kinds?.[i]==="source_note");
      $("source-notes").hidden=!notes.length;$("source-note-list").innerHTML=notes.map(row=>`<li>${escape(row[1])}</li>`).join("");
      $("quantity").innerHTML=table.fields.map((f,i)=>`<option value="${i}">${escape(f.name)}${f.unit?` (${escape(f.unit)})`:""}</option>`).join("");
      const preferred={pixl:"SiO2",dan:"CTN_AVERAGE",mb:"fe2d1 ol pct"}[state.group.id];
      state.quantity=Math.max(0,table.fields.findIndex(f=>f.name===preferred));$("quantity").value=state.quantity;
      $("provenance").textContent=`${table.id}::${table.version}. Original product SHA-256: ${table.source_sha256}. PDS label SHA-256: ${table.label_sha256}. Table begins at source byte ${table.source_table_offset_bytes}. Row numbers below are 1-based data-table records, excluding headers.`;
      $("geography").textContent=state.index.geography;
      $("observation").hidden=false;
      filterRows();quantityChanged();
      status(`Verified ${number(product.rows)} source table records · ${number(table.measurement_row_count)} observation rows.`);
    } catch(error) {if(token===state.token)status(error.message,true);}
  }
  function selectedColumns() {
    const fields=state.table.fields, q=state.quantity;
    const columns=new Set([q]);
    const name=fields[q].name;
    const errorNames=[name+"_err",name.replace(/ pct$/," err"),name.replace(/_AVERAGE$/,"_ERROR")];
    const e=fields.findIndex((f,i)=>i!==q&&errorNames.includes(f.name));if(e>=0)columns.add(e);
    columns.add(0);if(state.group.id==="mb")columns.add(1);
    if(state.group.id==="dan") {
      const time=fields.findIndex(f=>f.name==="TIME_BIN_START");if(time>=0)columns.add(time);
    }
    return [...columns];
  }
  function filterRows() {
    const query=$("row-search").value.toLowerCase().trim();
    state.rows=state.table.rows.map((row,index)=>({row,index})).filter(({row,index})=>state.table.row_kinds?.[index]!=="source_note"&&(!query||`${index+1} ${row.join(" ")}`.toLowerCase().includes(query)));
    state.page=0;renderRows();
  }
  function renderRows() {
    if(!state.table)return;
    const columns=selectedColumns();
    $("head").innerHTML="<tr><th>Record</th>"+columns.map(i=>`<th>${escape(state.table.fields[i].name)}</th>`).join("")+"<th>Details</th></tr>";
    const slice=state.rows.slice(state.page*PAGE,(state.page+1)*PAGE);
    $("rows").innerHTML=slice.map(({row,index})=>`<tr><td>${index+1}</td>${columns.map(i=>`<td>${escape(row[i])}</td>`).join("")}<td><button class="row-button" type="button" data-record="${index}">Inspect row ${index+1}</button></td></tr>`).join("");
    $("row-count").textContent=`${number(state.rows.length)} matching rows`;
    $("page").textContent=`${state.page+1} / ${Math.max(1,Math.ceil(state.rows.length/PAGE))}`;
    $("previous").disabled=state.page===0;$("next").disabled=(state.page+1)*PAGE>=state.rows.length;
  }
  function inspect(index) {
    const row=state.table.rows[index];$("detail-title").textContent=`Record ${index+1} · ${state.product.target||state.group.instrument}`;
    $("detail-rows").innerHTML=state.table.fields.map((field,i)=>`<tr><td>${escape(field.name)}</td><td>${escape(row[i])}</td><td>${field.unit?`${escape(field.unit)} · `:""}${escape(field.description)}${field.special_constants?` · Special constants: ${escape(JSON.stringify(field.special_constants))}`:""}</td></tr>`).join("");
    $("details").hidden=false;$("details").scrollIntoView({behavior:"smooth",block:"start"});
  }
  function quantityChanged(){if(!state.table)return;state.quantity=Number($("quantity").value);const f=state.table.fields[state.quantity];$("quantity-description").textContent=[f.unit,f.description].filter(Boolean).join(" · ");renderRows();plot();}
  function plot() {
    const canvas=$("plot"),ctx=canvas.getContext("2d"),w=Math.max(300,Math.floor(canvas.getBoundingClientRect().width)),h=300,dpr=Math.min(2,window.devicePixelRatio||1);
    canvas.width=w*dpr;canvas.height=h*dpr;canvas.style.height=h+"px";ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,w,h);ctx.fillStyle="#b6c7c5";ctx.font="12px system-ui";
    const phaseField=state.group.id==="mb"&&/ (pct|err)$/.test(state.table.fields[state.quantity].name);
    const vals=state.table.rows.map((r,i)=>({x:i+1,y:r[state.quantity]})).filter(p=>numeric(p.y)&&(!phaseField||p.y!==0));
    if(!vals.length){ctx.fillText("This field is text or contains no finite numeric values. Use the table below.",40,90);$("plot-caption").textContent="No numerical plot for the selected field.";return;}
    let min=Infinity,max=-Infinity;for(const p of vals){min=Math.min(min,p.y);max=Math.max(max,p.y);}const range=max-min||Math.max(1,Math.abs(min)*.1);const lo=min-.05*range,hi=max+.05*range;
    const left=w<500?65:90,right=w-25,top=25,bottom=h-50;
    ctx.strokeStyle="#344348";ctx.lineWidth=1;
    const fmt=n=>Math.abs(n)>=100000||Math.abs(n)>0&&Math.abs(n)<.001?n.toExponential(2):Number(n.toPrecision(5)).toString();
    for(let i=0;i<=4;i++){const y=top+i*(bottom-top)/4;ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();ctx.fillStyle="#b6c7c5";ctx.fillText(fmt(hi-i*(hi-lo)/4),8,y+5);}
    for(let i=0;i<=4;i++){const x=left+i*(right-left)/4;const record=1+i*Math.max(0,state.table.rows.length-1)/4;ctx.fillText(String(Math.round(record)),x-8,bottom+24);}
    ctx.textAlign="center";ctx.fillText("Source record",(left+right)/2,h-6);ctx.textAlign="left";
    ctx.fillStyle="#b9e6c5";
    for(const p of vals){const x=left+(p.x-1)/Math.max(1,state.table.rows.length-1)*(right-left),y=bottom-(p.y-lo)/(hi-lo)*(bottom-top);ctx.beginPath();ctx.arc(x,y,2.3,0,2*Math.PI);ctx.fill();}
    $("plot-caption").textContent=`${state.table.fields[state.quantity].name}: ${number(vals.length)} finite numerical values are shown in source record order. ${phaseField?"Source phase zeros mean a component was not fitted; those zeros remain in the table and are omitted from this plot. ":""}This is an observation-space plot; it does not show geographic distance or merge samples. Reported errors are retained in the table and row details.`;
    canvas.setAttribute("aria-label",`${state.table.fields[state.quantity].name}: ${vals.length} values, source range ${min} to ${max}. Full values in the measurement table.`);
  }
  function exportJSON(){if(!state.table)return;const blob=new Blob([JSON.stringify({group:state.group.id,basis:state.group.basis,zero_note:state.group.zero_note,...state.table},null,2)],{type:"application/json"});const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=state.table.id.split(":").pop()+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  $("instrument").addEventListener("change",groupChanged);$("product").addEventListener("change",loadProduct);$("search").addEventListener("input",filterProducts);$("quantity").addEventListener("change",quantityChanged);$("row-search").addEventListener("input",filterRows);
  $("previous").addEventListener("click",()=>{state.page--;renderRows();});$("next").addEventListener("click",()=>{state.page++;renderRows();});$("rows").addEventListener("click",e=>{const button=e.target.closest("[data-record]");if(button)inspect(Number(button.dataset.record));});$("export").addEventListener("click",exportJSON);
  window.addEventListener("resize",()=>{if(state.table&&!$("observation").hidden)plot();});
  fetchJSON("rover-sensors.json").then(index=>{state.index=index;$("instrument").innerHTML=index.groups.map(g=>`<option value="${escape(g.id)}">${escape(g.instrument)} · ${escape(g.mission)}</option>`).join("");$("instrument").disabled=false;$("search").disabled=false;groupChanged();}).catch(e=>status(e.message,true));
})();
