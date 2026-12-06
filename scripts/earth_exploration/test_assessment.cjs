'use strict';
const assert = require('node:assert/strict');
const {evaluateFieldSite} = require('../../dist/earth-exploration/assessment.js');
const scope = {commodity:'Gold',column:'Au_ppm',unit:'ppm',threshold:0.5};
function assay(id, lon, result, extra={}) {
  return {imported:true,id,category:'Geochemistry',source:'area.csv',layer:'area.csv',coordinates:[lon,48.0],
    attributes:{id,Au_ppm:result,sample_medium:'rock',method:'fire assay',...extra}};
}
function evaluate(rows, options={}) {return evaluateFieldSite({records:rows}, {...scope,...options});}

const a=assay('A',-81,0.5),b=assay('B',-81.001,0.62),c=assay('C',-81.002,0.13);
const yes=evaluate([a,b,c]);
assert.equal(yes.summary.supportingLocations,2);
assert.equal(yes.verdict,'Prioritise a verification visit');
assert.equal(yes.summary.locations,3);
assert.equal(yes.summary.atOrAbove,2);
const desk=evaluate([{...a,imported:false},{...a,category:'Occurrences'}]);
assert.equal(desk.summary.fieldRecords,0);
assert.equal(desk.verdict,'Field measurements needed');
assert.equal(evaluate([a],{column:'',unit:'',threshold:null}).verdict,'Geological context only');
const no=evaluate([c]);assert.equal(no.verdict,'Lower priority under this screen');
assert.equal(evaluate([a]).verdict,'Verify the anomaly first');
assert.equal(evaluate([a,assay('AA',-81,0.9)]).summary.supportingLocations,1);
assert.equal(evaluate([a,b,assay('AA',-81,0.1)]).verdict,'Verify the anomaly first');
assert.equal(evaluate([a,assay('A',-81.3,0.9)]).summary.excluded,2);
assert.equal(evaluate([a,assay('B',-81.001,1,{sample_medium:'soil'})]).verdict,'Verify the anomaly first');
const desc=evaluate([a,b],{threshold:null});
assert.equal(desc.verdict,'Descriptive evidence only');assert.equal(desc.summary.compared,0);
assert(desc.findings.some(s=>s.includes('0.5 to 0.62 ppm') && s.includes('B (area.csv)')));
for (const value of ['<0.2','>0.7','ND','--',null,true,'',NaN,Infinity,'0x10',-995]){
  assert.equal(evaluate([assay('E',-81,value)]).summary.compared,0);
}
for(const extra of [{qa_flag:'failed'},{sample_role:'blank'},{qualifier:'J'},{unit:'ppb'},{analyte:'Cu'}]){
  assert.equal(evaluate([assay('E',-81,3,extra)]).summary.compared,0);
}
assert.equal(evaluate([{...a,coordinates:undefined}, {...b,coordinates:['-80',48]}]).summary.excluded,2);
assert.equal(evaluate([a],{unit:'ppb'}).summary.compared,0);
assert.equal(evaluate([a],{commodity:'Copper'}).summary.compared,0);
for(const threshold of [undefined,0,' ',null,NaN,-2]){
  assert.equal(evaluate([a],{threshold}).summary.compared,0);
}
assert.equal(evaluate([a],{column:'latitude'}).summary.compared,0);
assert(evaluateFieldSite({records:[],coverage:{missing:['Faults']}}).limitations.some(s=>s.includes('Faults')));
const basis = '95th percentile of project rock assays, same method';
assert(evaluate([a,b],{thresholdBasis:basis}).findings.some(s=>s.includes(basis)));
assert(yes.limitations.some(s=>s.includes('no documented basis')));
assert(!desc.limitations.some(s=>s.includes('no documented basis')));
assert.equal(evaluate([a,b],{thresholdBasis:basis}).summary.thresholdBasis,basis);
for(const metadata of [{method:''},{method:'unknown'},{sample_medium:'N/A'}]){
  const uncertain=evaluate([a,assay('B',-81.001,0.8,metadata)]);
  assert.equal(uncertain.summary.compared,2);
  assert.equal(uncertain.verdict,'Verify the anomaly first');
  assert(uncertain.rationale.includes('medium or analytical method'));
  assert(uncertain.measurements[1].status.includes('verify'));
  assert.equal(evaluate([assay('E',-81,0.1,metadata)]).verdict,'Verify the measurements first');
}
const noSourceUnit=assay('E',-81,1,{Au:3});
const uncheckedUnit=evaluate([noSourceUnit],{column:'Au'});
assert.equal(uncheckedUnit.verdict,'Verify the measurements first');
assert.equal(uncheckedUnit.summary.compared,0);
assert.equal(uncheckedUnit.measurements[0].unit,'');
assert.equal(evaluate([noSourceUnit],{column:'Au',threshold:null}).summary.accepted,0);
const declaredUnit=assay('F',-81.001,1,{Au:2,Au_units:'ppm'});
assert.equal(evaluate([declaredUnit],{column:'Au'}).summary.accepted,1);
assert.equal(evaluate([declaredUnit,noSourceUnit],{column:'Au'}).verdict,'Verify the anomaly first');
assert.equal(evaluate([assay('E',-81,3,{Au_ppm_unit:'ppm',units:'ppb'})]).summary.compared,0);
assert.equal(evaluate([a,b,assay('X',-82,1,{qa_status:'accepted','QC Flag':'hold'})]).verdict,'Verify the anomaly first');
for(const extra of [{sample_type:'lab_duplicate'},{is_blank:true},{sample_role:'field-replicate'}]){
  assert.equal(evaluate([assay('X',-82,1,extra)]).measurements[0].status,'Control or replicate sample');
}
for(const extra of [{sample_type:'drill_core'},{hole_id:'DDH-17'},{from_m:5,to_m:7}]){
  const drill=evaluate([assay('X',-82,1,extra)]);
  assert.equal(drill.summary.compared,0);
  assert(drill.nextSteps.some(s=>s.includes('assay intervals')));
}
assert.equal(evaluate([{...a,geometryType:'LineString'}]).summary.accepted,0);
console.log('Field assessment screening tests passed.');
