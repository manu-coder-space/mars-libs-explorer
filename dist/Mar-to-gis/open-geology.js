'use strict';
const element = id => document.getElementById(id);
async function loadEvidence() {
  const response = await fetch('open-geology.json');
  if (!response.ok) throw new Error('Evidence unavailable');
  const data = await response.json();
  const instrument = element('instrument'), pair = element('pair'), target = element('target');
  function showPair() {
    const {a, b, n, rho} = data.chemistry[instrument.value].pairs[pair.selectedIndex];
    element('chem').textContent = a + ' / ' + b + ' · Spearman ρ = ' + (rho ?? 'undefined') + ' · ' + n.toLocaleString() + ' paired measurements';
  }
  function selectInstrument() {
    const group = data.chemistry[instrument.value];
    pair.replaceChildren(...group.pairs.map(p => new Option(p.a + ' / ' + p.b)));
    showPair();
  }
  function showBand() {
    const s = data.swir.spectra[target.selectedIndex];
    element('band').textContent = s.id + ' · sol ' + s.sol + ' · deepest absorption at ' + s.center_nm + ' nm · depth ' + (100 * s.depth).toFixed(2) + '%';
  }
  instrument.replaceChildren(...Object.keys(data.chemistry).map(k => new Option(k, k)));
  target.replaceChildren(...data.swir.spectra.map(s => new Option(s.target)));
  instrument.onchange = selectInstrument;
  pair.onchange = showPair;
  target.onchange = showBand;
  const unitOxide = element('unit-oxide');
  const oxides = [...new Set(Object.values(data.jezero).flatMap(group => Object.keys(group.oxides)))];
  unitOxide.replaceChildren(...oxides.map(name => new Option(name)));
  function showUnits() {
    const rows = Object.entries(data.jezero).map(([code, group]) => {
      const stat = group.oxides[unitOxide.value];
      const row = document.createElement('tr');
      for (const value of [code + ' · ' + group.name, stat?.n ?? 0, stat?.median_wt_pct?.toFixed(2) ?? '—']) {
        row.insertCell().textContent = value;
      }
      return row;
    });
    element('units').replaceChildren(...rows);
  }
  unitOxide.onchange = showUnits;
  showUnits();
  selectInstrument();
  showBand();
  element('source').href = data.swir.source;
  element('status').textContent = 'Archive snapshot · ' + Object.values(data.chemistry).map(g => g.points.toLocaleString() + ' ' + g.source.split('/').pop().split('.')[0] + ' science points').join(' · ') + ' · ' + target.length + ' SWIR spectra';
}
loadEvidence().catch(e => { element('status').textContent = 'Could not load the analysis snapshot. ' + e.message; });
if (location.hostname === '127.0.0.1') {
  const form = element('ask');
  form.hidden = false;
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    element('answer').textContent = 'Reading evidence…';
    try {
      const response = await fetch('/api/interpret', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({question:element('question').value})});
      if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Start the OpenGeoAgent local server using the setup link.');
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      element('answer').textContent = data.answer + '\nTools used: ' + (data.tools.join(', ') || 'none');
    } catch (error) { element('answer').textContent = error.message; }
    finally { button.disabled = false; }
  };
}
