/* Site assessment controls. The map supplies a fresh, radius-scoped evidence brief. */
'use strict';
window.FieldPanel = (() => {
  const byId = id => document.getElementById(id);
  const form = byId('field-form');
  const measurement = byId('field-column');
  const unit = byId('field-unit');
  const threshold = byId('field-threshold');
  const basis = byId('field-basis');
  const result = byId('field-result');
  const message = byId('field-message');
  let site = null;
  let assessed = null;
  let presetSite = null;
  let pendingPreset = null;
  let fieldNotes = [];

  function clearAssessment() {
    assessed = null;
    result.hidden = true;
    message.textContent = '';
  }

  function updateBasis() {
    const usable = threshold.value !== '' && Number.isFinite(threshold.valueAsNumber) && threshold.valueAsNumber > 0;
    threshold.setCustomValidity(threshold.value !== '' && !usable ? 'Enter a threshold greater than zero.' : '');
    basis.disabled = !usable;
    basis.value = '';
    fieldNotes = [];
  }

  function setMeasurementControls() {
    const screening = measurement.value !== '';
    unit.disabled = threshold.disabled = !screening;
    unit.required = screening;
    unit.value = '';
    threshold.value = '';
    updateBasis();
  }

  function measurementColumns(records) {
    const found = new Set();
    const metadata = /\b(id|identifier|objectid|oid|sampleid|uuid|fid|gid|catalog|catalogue|accession|batch|code|labno|no|number|label|group|control|year|month|day|date|time|trend|azimuth|dip|longitude|latitude|lon|long|lat|lng|easting|northing|elevation|depth|precision|accuracy|detection|limit|lod|loq|mdl|flag|qa|qc|qaqc|replicate|duplicate|qualifier|zone|epsg|datum|utm|x|y|z)\b/i;
    const administrative = /^(?:sample|catalogue|catalog|record|station|survey|campaign|lab|project|certificate|mapsheet|method|medium)(?:id|no|nr|number|code)?$/i;
    const reading = /^(?:[<>]=?|[≤≥])?\s*[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i;
    for (const record of records) {
      if (!record.imported || !['Geochemistry', 'Field observations'].includes(record.category)) continue;
      for (const [name, value] of Object.entries(record.attributes || {})) {
        const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^a-z0-9]+/gi, ' ');
        if (!metadata.test(words) && !administrative.test(words.replace(/ /g, '')) && reading.test(String(value).trim())) found.add(name);
      }
    }
    return Array.from(found).sort((a, b) => a.localeCompare(b));
  }

  function setSite(brief) {
    clearAssessment();
    site = brief?.site && Array.isArray(brief.records) ? brief : null;
    if (presetSite && (!site || presetSite !== siteKey(site))) resetPreset();
    byId('field-run').disabled = !site;
    const selected = measurement.value;
    const columns = measurementColumns(site?.records || []);
    measurement.replaceChildren(new Option('Geological context only', ''));
    for (const name of columns) measurement.add(new Option(name, name));
    if (columns.includes(selected)) measurement.value = selected;
    else setMeasurementControls();
    if (site) {
      const {latitude, longitude} = site.site;
      byId('field-location').textContent = Number(latitude).toFixed(5) + '°, ' + Number(longitude).toFixed(5) + '° · ' +
        site.radius_km + ' km radius · ' + site.records.length.toLocaleString() + ' evidence records · ' +
        columns.length + ' measured column' + (columns.length === 1 ? '' : 's');
    } else byId('field-location').textContent = 'Select a site on the map to begin.';
    if (site && pendingPreset) applyPreset(pendingPreset);
  }

  function siteKey(brief) {
    return [brief.site.latitude, brief.site.longitude, brief.radius_km].join('/');
  }

  function resetPreset() {
    form.reset();
    setMeasurementControls();
    presetSite = null;
  }

  function applyPreset(preset) {
    if (!site) {
      pendingPreset = preset;
      return;
    }
    pendingPreset = null;
    presetSite = siteKey(site);
    byId('field-name').value = preset.siteName || '';
    byId('field-commodity').value = preset.commodity || '';
    measurement.value = preset.column || '';
    setMeasurementControls();
    if (preset.column && measurement.value !== preset.column) {
      clearAssessment();
      message.textContent = 'The example measurement column is unavailable at this site.';
      return;
    }
    if (measurement.value) {
      unit.value = preset.unit || '';
      threshold.value = preset.threshold ?? '';
      updateBasis();
      if (!basis.disabled) basis.value = preset.thresholdBasis || '';
    }
    fieldNotes = Array.isArray(preset.fieldNotes) ? preset.fieldNotes.filter(note => typeof note === 'string') : [];
    form.requestSubmit();
  }

  function loading() {
    clearAssessment();
    if (presetSite) resetPreset();
    pendingPreset = null;
    site = null;
    byId('field-run').disabled = true;
    byId('field-location').textContent = 'Retrieving evidence for the selected site…';
  }

  function detailBlock(title, items) {
    if (!Array.isArray(items) || !items.length) return [];
    const box = document.createElement('div');
    const header = document.createElement('h4');
    header.textContent = title;
    const list = document.createElement('ul');
    for (const value of items) {
      const item = document.createElement('li');
      item.textContent = value;
      list.append(item);
    }
    box.append(header, list);
    return [box];
  }

  form.addEventListener('input', clearAssessment);
  form.addEventListener('change', clearAssessment);
  measurement.addEventListener('change', setMeasurementControls);
  threshold.addEventListener('input', updateBasis);
  byId('field-commodity').addEventListener('input', () => { fieldNotes = []; });
  unit.addEventListener('input', () => {
    threshold.value = '';
    updateBasis();
  });
  byId('field-import').addEventListener('click', () => {
    byId('kind').value = 'Geochemistry';
    byId('files').click();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    clearAssessment();
    if (!site || !form.reportValidity()) return;
    const options = {
      siteName: byId('field-name').value.trim(),
      commodity: byId('field-commodity').value.trim(),
      column: measurement.value,
      unit: measurement.value ? unit.value.trim() : '',
      threshold: measurement.value && threshold.value !== '' ? threshold.valueAsNumber : null,
      thresholdBasis: basis.disabled ? '' : basis.value.trim(),
      fieldNotes: fieldNotes.slice()
    };
    if (options.column && (!options.unit || (options.threshold !== null && (!Number.isFinite(options.threshold) || options.threshold <= 0)))) {
      message.textContent = 'Enter the original measurement unit. A follow-up threshold must be greater than zero.';
      return;
    }
    try {
      const assessment = window.evaluateFieldSite(site, options);
      byId('field-verdict').textContent = assessment.verdict;
      byId('field-rationale').textContent = assessment.rationale;
      byId('field-details').replaceChildren(
        ...detailBlock('Evidence', assessment.findings),
        ...detailBlock('Field interpretation', options.fieldNotes),
        ...detailBlock('Uncertainty', assessment.limitations),
        ...detailBlock('Recommended follow-up', assessment.nextSteps)
      );
      assessed = {site, options, assessment};
      result.hidden = false;
      byId('field-verdict').focus({preventScroll: true});
    } catch (error) {
      message.textContent = 'Assessment unavailable. ' + error.message;
    }
  });
  for (const [id, action] of [['field-download', 'download'], ['field-print', 'print']]) {
    byId(id).addEventListener('click', () => {
      if (!assessed) return;
      try {
        window.FieldReports[action](assessed.site, assessed.options, assessed.assessment);
      } catch (error) {
        message.textContent = 'Report unavailable. ' + error.message;
      }
    });
  }
  return {setSite, loading, applyPreset};
})();
