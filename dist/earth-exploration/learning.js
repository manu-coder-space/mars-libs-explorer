/* Project-specific screening with explicit predictors and group-held-out validation. */
'use strict';
function trainScreening(rows, predictors) {
  if (!predictors.length || new Set(predictors).size!==predictors.length ||
      predictors.some(p=>['label','id','group','longitude','latitude','lon','lat'].includes(p))) {
    throw Error('Choose distinct numeric measurements. Identifiers, coordinates, groups and labels are reserved.');
  }
  if (!rows.length || rows.length>50000 || predictors.length>30) throw Error('Use up to 50,000 rows and 30 predictors per run.');
  const seen=new Set();
  const examples=rows.map((r,i)=>{
    const id=String(r.id??'').trim(), group=String(r.group??'').trim(), label=String(r.label??'').trim();
    if(!id||seen.has(id)||!group||!['','0','1'].includes(label))throw Error('Check the unique ID, group and 0/1/blank label on row '+(i+2));
    seen.add(id);
    const x=predictors.map(k=>{
      const raw=r[k];
      if(raw==null||String(raw).trim()===''||!Number.isFinite(Number(raw)))throw Error('Invalid '+k+' at '+id);
      return Number(raw);
    });
    return {id,group,label:label===''?null:Number(label),x};
  });
  const known=examples.filter(r=>r.label!==null), groups=[...new Set(known.map(r=>r.group))];
  if(groups.length<2||groups.length>100)throw Error('Use 2–100 independently defined validation groups among labelled rows.');
  function fit(data){
    const counts=[0,0],sum=[predictors.map(()=>0),predictors.map(()=>0)];
    const mean=predictors.map(()=>0),m2=predictors.map(()=>0);
    data.forEach((r,i)=>{counts[r.label]++;r.x.forEach((v,j)=>{
      sum[r.label][j]+=v;const delta=v-mean[j];mean[j]+=delta/(i+1);m2[j]+=delta*(v-mean[j]);
    });});
    if(Math.min(...counts)<1)throw Error('Both classes must remain in training when each group is held out.');
    const neg=sum[0].map(v=>v/counts[0]),pos=sum[1].map(v=>v/counts[1]);
    const weights=m2.map((v,j)=>v>0?(pos[j]-neg[j])/(v/data.length):0);
    return r=>r.x.reduce((s,v,j)=>s+(v-(neg[j]+pos[j])/2)*weights[j],0);
  }
  const held=[];
  for(const group of groups){
    const score=fit(known.filter(r=>r.group!==group));
    for(const r of known.filter(r=>r.group===group))held.push({id:r.id,group,label:r.label,score:score(r)});
  }
  const recalls=[0,1].map(k=>{const subset=held.filter(r=>r.label===k);return subset.filter(r=>r.score!==0&&Number(r.score>0)===k).length/subset.length;});
  const model=fit(known);
  const ranked=examples.filter(r=>r.label===null).map(r=>({id:r.id,group:r.group,score:model(r)})).sort((a,b)=>b.score-a.score);
  return {method:'Standardized nearest class centroid; higher score means closer to positive class. Zero denotes a tie. Scores are not probabilities.',
    predictors,training_rows:known.length,groups:groups.length,validation:'Leave one supplied group out; class means and scaling refitted within each training fold. Ties counted as incorrect.',
    balanced_accuracy:(recalls[0]+recalls[1])/2,negative_recall:recalls[0],positive_recall:recalls[1],held_out_predictions:held,ranked};
}
if(typeof module==='object')module.exports={trainScreening};
