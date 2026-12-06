/* Reconnaissance screening of the point samples in one radius-scoped evidence brief. */
'use strict';
function evaluateFieldSite(brief = {}, options = {}) {
  const text = value => value == null ? '' : String(value).trim();
  const normal = value => text(value).toLowerCase();
  const key = value => normal(value).replace(/[\s-]+/g, '_');
  const number = value => {
    if (typeof value === 'number') return value;
    return typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) ? Number(value) : NaN;
  };
  const unitKey = value => normal(value).replace(/\s/g, '').replace(/μ/g, 'µ')
    .replace(/^wt(?:\.|_)?%$|^percent$|^pct$/, '%');
  const documented = value => text(value) && !/^(?:unknown|unspecified|not (?:known|reported|recorded|specified|available|provided|applicable)|n\/?a|n\.r\.|none|null|-)$/i.test(text(value));
  const column = text(options.column), unit = text(options.unit), commodity = text(options.commodity);
  const threshold = number(options.threshold), thresholdBasis = text(options.thresholdBasis);
  const canCompare = Boolean(column && documented(unit) && Number.isFinite(threshold) && threshold > 0);
  const records = Array.isArray(brief.records) ? brief.records : [];
  const field = records.filter(r => r.imported !== false && ['Geochemistry', 'Field observations'].includes(r.category));
  const measurements = [], findings = [], limitations = [], nextSteps = [];
  const locations = new Map(), samples = new Map(), methods = new Set(), media = new Set();
  let missingProtocol = false, missingUnits = 0, qaFlags = 0, drillRecords = 0;
  const suffixUnit = column.match(/(?:^|[_\s(\[])(ppm|ppb|pct|wt[.\s]*%|%|mg\/kg|g\/t|[µμu]g\/g)[)\]]?$/i)?.[1];
  const analytes = {au:'gold', ag:'silver', cu:'copper', ni:'nickel', zn:'zinc', co:'cobalt', pb:'lead', li:'lithium', fe:'iron', u:'uranium'};
  const analyteKey = v => analytes[normal(v)] || normal(v);
  const headerAnalyte = normal(column).split(/[_\s(\[]/)[0];
  const knownAnalyte = Object.hasOwn(analytes, headerAnalyte) || Object.values(analytes).includes(headerAnalyte);
  const reserved = /(^|[\s_-])(id|identifier|objectid|oid|sampleid|year|date|latitude|lat|longitude|lon|lng|easting|northing|elevation|depth|from|to|precision|accuracy|detection|limit|lod|loq|flag|qa|qc|replicate|duplicate|qualifier|zone|epsg|utm|x|y|z|label|group)([\s_-]|$)/i.test(column);
  const control = /\b(?:blank|crm|standard|duplicate|replicate|dupe)\b/i;
  const qaPass = new Set(['pass', 'passed', 'ok', 'accepted', 'valid', 'verified', 'none', '0', 'false']);
  const binaryFlag = value => ['true', '1', 'yes', 'y'].includes(normal(value));

  for (const r of field) {
    const original = r.attributes || {};
    const attr = Object.fromEntries(Object.entries(original).map(([k, v]) => [key(k), v]));
    const sampleKey = text(attr.sample_id ?? attr.sampleid ?? attr.id);
    const value = Object.hasOwn(original, column) ? original[column] : undefined;
    const statedUnits = [attr[key(column) + '_unit'], attr[key(column) + '_units'], attr.unit, attr.units].filter(documented);
    const declared = text(statedUnits[0]);
    const coordinates = r.coordinates;
    const point = (!r.geometryType || r.geometryType === 'Point') && Array.isArray(coordinates) && coordinates.length >= 2 &&
      Number.isFinite(coordinates[0]) && Math.abs(coordinates[0]) <= 180 &&
      Number.isFinite(coordinates[1]) && Math.abs(coordinates[1]) <= 90;
    const loc = point ? coordinates.slice(0, 2).map(n => n.toFixed(5)).join(',') : '';
    const row = {id:text(r.id), source:text(r.source || r.layer), value:text(value), unit:declared || suffixUnit || '',
      status:'', coordinates:point ? coordinates.slice(0, 2) : null};
    measurements.push(row);
    const material = normal([attr.sample_medium, attr.medium, attr.sample_type, attr.material].find(documented));
    const method = normal([attr.analytical_method, attr.assay_method, attr.method].find(documented));
    const quality = [attr.qa_status, attr.qa_flag, attr.qc_status, attr.qc_flag, attr.quality_flag, attr.qaqc_status, attr.qaqc_flag,
      attr[key(column) + '_qa_flag'], attr[key(column) + '_qc_flag']].map(normal).filter(Boolean);
    const qualified = [attr[key(column) + '_qualifier'], attr.qualifier, attr.result_qualifier]
      .some(v => text(v) && !['=', 'eq', 'quantified'].includes(normal(v)));
    const controlRow = [attr.sample_medium, attr.medium, attr.sample_type, attr.material, attr.qa_type, attr.qc_type, attr.sample_role]
      .some(v => control.test(text(v).replace(/[_-]/g, ' '))) ||
      [attr.is_blank, attr.is_duplicate, attr.is_replicate, attr.is_standard, attr.is_control].some(binaryFlag);
    const drillRow = [attr.sample_medium, attr.medium, attr.sample_type, attr.material, attr.sample_role, attr.feature_type]
      .some(v => /\b(?:core|drill(?:ing)?|borehole|downhole|collar|rc (?:chip|cutting)s?)\b/i.test(text(v).replace(/[_-]/g, ' '))) ||
      [attr.hole_ident, attr.hole_id, attr.holeid, attr.drillhole_id, attr.drillhole, attr.borehole_id].some(documented) ||
      (documented(attr.from_m ?? attr.depth_from) && documented(attr.to_m ?? attr.depth_to));
    const analyte = attr.analyte ?? attr.element ?? attr.commodity;
    if (!column || !documented(unit)) row.status = 'Measurement column and unit required';
    else if (reserved) row.status = 'Identifier, coordinate or metadata field';
    else if (!point) row.status = 'Point coordinates required';
    else if (typeof value !== 'string' && typeof value !== 'number' || !text(value)) row.status = 'Missing measurement';
    else if (commodity && (analyte && analyteKey(analyte) !== analyteKey(commodity) || knownAnalyte && analyteKey(headerAnalyte) !== analyteKey(commodity))) row.status = 'Target analyte differs';
    else if (drillRow) {
      row.status = 'Review drill log and downhole intervals separately';
      drillRecords++;
    } else if (quality.some(v => !qaPass.has(v))) {
      row.status = 'Review QA flag (' + quality.filter(v => !qaPass.has(v)).join(', ') + ')';
      qaFlags++;
    } else if (controlRow) row.status = 'Control or replicate sample';
    else if (!Number.isFinite(number(value)) || number(value) < 0) row.status = 'Non-numeric, censored or invalid result';
    else if (qualified) row.status = 'Qualified result';
    else if (!declared && !suffixUnit) {
      row.status = 'Confirm unit in source data';
      missingUnits++;
    } else if ([suffixUnit, ...statedUnits].some(v => v && unitKey(v) !== unitKey(unit))) row.status = 'Unit differs from screening unit';
    else {
      row.value = number(value);
      row.status = canCompare ? (row.value >= threshold ? 'At or above threshold' : 'Below threshold') : 'Descriptive only';
      if (!method || !material) row.status += ' (verify medium and method)';
      if (sampleKey) {
        if (!samples.has(sampleKey)) samples.set(sampleKey, new Set());
        samples.get(sampleKey).add(loc);
      }
      if (!locations.has(loc)) locations.set(loc, []);
      locations.get(loc).push({row, sampleKey, material, method});
    }
  }

  let compared = 0, acceptedRows = 0, populated = 0, aboveRows = 0, supporting = 0, mixed = 0;
  let lowest = Infinity, highest = null;
  for (const group of locations.values()) {
    const accepted = [];
    for (const {row, sampleKey, material, method} of group) {
      if (sampleKey && samples.get(sampleKey).size > 1) {
        row.status = 'Sample ID reused at differing locations';
        continue;
      }
      if (method) methods.add(method);
      if (material) media.add(material);
      if (!method || !material) missingProtocol = true;
      accepted.push(row);
    }
    if (!accepted.length) continue;
    populated++;
    acceptedRows += accepted.length;
    for (const row of accepted) {
      lowest = Math.min(lowest, row.value);
      if (!highest || row.value > highest.value) highest = row;
    }
    if (!canCompare) continue;
    compared += accepted.length;
    const hits = accepted.filter(r => r.value >= threshold).length;
    aboveRows += hits;
    if (hits === accepted.length) supporting++;
    else if (hits) mixed++;
  }
  const summary = {fieldRecords:field.length, accepted:acceptedRows, compared, locations:populated, supportingLocations:supporting,
    mixedLocations:mixed, atOrAbove:aboveRows, excluded:field.length - acceptedRows, contextRecords:records.length - field.length,
    threshold:Number.isFinite(threshold) ? threshold : null, thresholdBasis, unit, column, commodity};
  const protocolIssues = [];
  if (missingProtocol) protocolIssues.push('the source is missing the sample medium or analytical method');
  if (methods.size > 1 || media.size > 1) protocolIssues.push('the results combine different methods or sample media');
  if (missingUnits) protocolIssues.push('one or more source units need confirmation');
  if (qaFlags) protocolIssues.push('a quality flag needs review against the original field or laboratory records');
  const checkProtocol = protocolIssues.length > 0;
  let verdict, rationale;
  if (!field.length) {
    verdict = 'Field measurements needed';
    rationale = 'The selected radius contains no imported geochemistry or field-observation records. A field-visit priority cannot yet be assigned from measured values.';
    nextSteps.push('Begin with a desk review of available source records and collect georeferenced field samples with the intended analyte, units, sample medium and analytical method.');
  } else if (!column) {
    verdict = 'Geological context only';
    rationale = 'This report describes the mapped site. Field measurements are available within the radius and can be assessed by selecting a measurement column and its original unit.';
    nextSteps.push('Choose a measurement and review its sample medium, analytical method, quality flags and local background before assigning field priority.');
  } else if (acceptedRows && !canCompare) {
    verdict = 'Descriptive evidence only';
    rationale = 'Usable field measurements are present. A project-specific threshold is needed to judge the strength of the anomaly.';
    nextSteps.push('Select a screening threshold supported by local background in the same sample medium, analytical method and units.');
  } else if (canCompare && checkProtocol && !aboveRows) {
    verdict = 'Verify the measurements first';
    rationale = 'A field priority cannot be assigned because ' + protocolIssues.join(' and ') + '.';
    nextSteps.push('Resolve the flagged records, separate analytical populations and rerun the screen before grading this site.');
  } else if (!canCompare || !compared) {
    verdict = 'Resolve inputs before assessment';
    rationale = !canCompare ? 'Select a measurement column and unit, then enter a positive project-specific threshold.' : 'No measurement passed the location, analyte, unit and result checks for this screen.';
    nextSteps.push('Check the measurement register and original field or laboratory file. Document the local background or control population used to choose the threshold.');
  } else if (supporting >= 2 && !mixed && !checkProtocol) {
    verdict = 'Prioritise a verification visit';
    rationale = supporting + ' distinct mapped locations have measurements consistently at or above the chosen threshold. A visit to repeat sampling and check the geological controls is supported.';
    nextSteps.push('Repeat sampling at the reported locations and between them. Include comparable off-target material, field duplicates and appropriate laboratory QA controls.');
  } else if (aboveRows) {
    verdict = 'Verify the anomaly first';
    rationale = checkProtocol ? 'At least one result reaches the threshold, but ' + protocolIssues.join(' and ') + '.' : 'At least one measurement reaches the chosen threshold. The available evidence needs confirmation before making this site a field priority.';
    nextSteps.push('Verify sample identity, coordinates, medium and assay method. Repeat the elevated result independently before expanding sampling.');
  } else {
    verdict = 'Lower priority under this screen';
    rationale = 'All ' + compared + ' comparable results fall below the chosen threshold. The analysed samples provide limited support for a follow-up visit on this criterion.';
    nextSteps.push('Review sample coverage, detection limits, local geology and alternative targets before deprioritising unsampled ground.');
  }
  if (highest) findings.push(acceptedRows + ' usable results span ' + lowest + ' to ' + highest.value + ' ' + unit + ' for ' + column + '. Highest result: ' + highest.id + ' (' + highest.source + ').');
  if (compared) {
    findings.push('Measurements at or above ' + threshold + ' ' + unit + ': ' + aboveRows + ' of ' + compared + '. Sample locations consistently at or above that threshold: ' + supporting + ' of ' + populated + '.');
    if (thresholdBasis) findings.push('Threshold basis: ' + thresholdBasis);
    else limitations.push('The screening threshold has no documented basis. Record its source and suitability for the local background, method and sample medium.');
  }
  if (mixed) findings.push(mixed + ' sampled locations contain results on both sides of the threshold. These locations provide conflicting evidence.');
  if (column && acceptedRows < field.length) findings.push('Field records excluded from the comparison: ' + (field.length - acceptedRows) + '. See the measurement register for each reason.');
  if (methods.size > 1 || media.size > 1) limitations.push('Multiple analytical methods or sample media occur in the screened records. Review them as separate populations before assigning field priority.');
  if (missingProtocol) limitations.push('Sample medium or analytical method is missing for one or more measurements. Confirm comparability against the original records.');
  if (missingUnits) limitations.push(missingUnits + ' field records have no source measurement unit. Confirm the unit in the original column name or unit field before comparing their values.');
  if (qaFlags) limitations.push('Records with unresolved QA flags: ' + qaFlags + '. Check field notes, laboratory certificates and affected batches before relying on these measurements.');
  if (drillRecords) nextSteps.push('Review drill collars, downhole surveys, assay intervals and interval lengths in section before interpreting subsurface continuity.');
  if (acceptedRows) limitations.push('Location counts group coordinates rounded to five decimal places. Spacing, spatial independence, sample representativeness and QA performance require field or laboratory review.');
  if (brief.coverage?.missing?.length) limitations.push('Survey layers unavailable: ' + brief.coverage.missing.join(', ') + '.');
  limitations.push('Economic viability requires independent evidence for grade continuity, tonnage, recovery, costs and access.');
  for (const layer of ['Occurrences', 'Faults', 'Drill collars']) {
    const nearest = records.filter(r => r.layer === layer && Number.isFinite(r.km)).reduce((near, r) => !near || r.km < near.km ? r : near, null);
    if (nearest) findings.push('Nearest ' + ({'Occurrences':'occurrence','Faults':'fault','Drill collars':'drill collar'})[layer] + ' record in the selected radius: ' + nearest.id + ' (' + nearest.km.toFixed(2) + ' km).');
  }
  if (brief.mapped_units?.length) findings.push('Mapped bedrock at the selected point: ' + brief.mapped_units.join(', ') + '.');
  return {verdict, rationale, findings, limitations, nextSteps, measurements, summary};
}
if (typeof module === 'object' && module.exports) module.exports = {evaluateFieldSite};
