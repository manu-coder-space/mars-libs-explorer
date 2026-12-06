/* Portable, self-contained HTML field reports and browser-native print/PDF. */
(() => {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c]);
  function externalLink(label, address) {
    try {
      const u = new URL(address);
      if (['http:', 'https:'].includes(u.protocol)) {
        return '<a href="' + escape(u.href) + '" rel="noreferrer noopener">' + escape(label) + '</a>';
      }
    } catch { /* Local project filenames have no external URL. */ }
    return escape(label);
  }
  function number(value, digits) {
    if (value === '' || value == null || !Number.isFinite(Number(value))) return '—';
    return Number(value).toFixed(digits);
  }
  function section(title, body) {
    return body ? '<section><h2>' + escape(title) + '</h2>' + body + '</section>' : '';
  }
  function list(values, ordered = false) {
    const items = (values || []).filter(x => typeof x === 'string' && x.trim());
    const tag = ordered ? 'ol' : 'ul';
    return items.length ? '<' + tag + '>' + items.map(x => '<li>' + escape(x) + '</li>').join('') + '</' + tag + '>' : '';
  }
  // Cells and the source link are individually escaped by their callers.
  function table(headers, cells) {
    if (!cells.length) return '';
    return '<div class="scroll"><table><thead><tr>' + headers.map(h => '<th scope="col">' + escape(h) + '</th>').join('') +
      '</tr></thead><tbody>' + cells.map(row => '<tr>' + row.map(x => '<td>' + x + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
  }
  function metadata(items) {
    return '<dl>' + items.map(([k,v]) => '<div><dt>' + escape(k) + '</dt><dd>' + escape(v ?? '—') + '</dd></div>').join('') + '</dl>';
  }
  function measurementRegister(measurements, records) {
    const key = (source, id, coordinates) => JSON.stringify([String(source || '').trim(),String(id ?? '').trim(),coordinates?.slice(0,2) ?? null]);
    const bySample = new Map();
    for (const record of records) {
      if (record.imported === false || !['Geochemistry','Field observations'].includes(record.category)) continue;
      const k = key(record.source || record.layer,record.id,record.coordinates);
      if (!bySample.has(k)) bySample.set(k,[]);
      bySample.get(k).push(record);
    }
    // Repeated identifiers can have different metadata, even at the same station.
    // Equal-key records arrive in the same order as their assessed measurements.
    for (const matches of bySample.values()) matches.reverse();
    return table(['Sample / record ID','Source','Latitude, longitude (WGS84)','Medium / method','Reported value','Unit','Assessment status'], measurements.map(m => {
      const record = bySample.get(key(m.source,m.id,m.coordinates))?.pop();
      const attr = Object.fromEntries(Object.entries(record?.attributes || {}).map(([k,v]) => [k.trim().toLowerCase(),v]));
      const medium = m.medium || attr.sample_medium || attr.medium || attr.sample_type || attr.material || 'Unreported';
      const method = m.method || attr.analytical_method || attr.method || 'Unreported';
      const xy = m.coordinates;
      const position = Array.isArray(xy) ? number(xy[1],5) + ', ' + number(xy[0],5) : 'Unreported';
      return [escape(m.id),escape(m.source),escape(position),escape(medium) + '<br>' + escape(method),
        escape(m.value ?? '—'),escape(m.unit || '—'),escape(m.status)];
    }));
  }
  function measurementChart(measurements, options) {
    const cut = Number(options.threshold);
    if (options.threshold == null || !String(options.threshold).trim() || !Number.isFinite(cut) || cut < 0) return '';
    const groups = ['At or above threshold','Below threshold'].map(status =>
      measurements.filter(m => m.status === status && Number.isFinite(m.value) && m.value >= 0)
        .sort((a,b) => b.value-a.value).slice(0,4));
    const rows = groups.flat();
    if (!rows.length) return '';
    const max = Math.max(cut,...rows.map(m => m.value));
    if (max <= 0) return '';
    const scale = v => 1 + v/max*198;
    const thresholdX = scale(cut).toFixed(2);
    const bars = rows.map(m => {
      const width = (scale(m.value)-1).toFixed(2);
      const fill = m.status === 'At or above threshold' ? '#196558' : '#69797b';
      const bar = '<svg aria-hidden="true" width="200" height="18" viewBox="0 0 200 18" preserveAspectRatio="none"><rect x="1" y="4" width="198" height="10" fill="#e1e9e3"/><rect x="1" y="4" width="'+width+'" height="10" fill="'+fill+'"/><line x1="'+thresholdX+'" x2="'+thresholdX+'" y1="0" y2="18" stroke="#171f1b" stroke-width="1.5" stroke-dasharray="3 1"/></svg>';
      return [escape(m.id),bar,escape(m.value) + ' ' + escape(m.unit),escape(m.status)];
    });
    return '<p>Up to four highest results per threshold group. Bars use a common linear scale from 0 to ' + escape(max) + ' ' + escape(options.unit) +
      '. The dashed line marks the screening threshold of ' + escape(cut) + ' ' + escape(options.unit) + '.</p>' +
      table(['Sample / record ID','Measured value on scale','Result','Threshold group'], bars);
  }
  const css = `
    *{box-sizing:border-box}html{color-scheme:light}
    body{margin:0;background:#e9eee8;color:#1d3337;font:15px/1.5 system-ui,sans-serif}
    main{width:min(100%,960px);margin:auto;padding:35px;background:#fffef8}
    header{border-top:5px solid #236b61;padding-top:15px}header p{color:#4d635e;margin:.25rem 0}
    h1,h2,h3{line-height:1.15;break-after:avoid}h1{font:600 38px/1.1 Georgia,serif;margin:8px 0 15px}
    h2{font:600 23px Georgia,serif;margin:0 0 10px}h3{font-size:16px;margin:12px 0 5px}
    section{margin:24px 0 0;padding-top:15px;border-top:1px solid #bbcac1}.decision{border-left:4px solid #236b61;background:#edf4ed;padding:14px 18px}
    .decision h2{margin:0}.decision p{margin:7px 0}dl{display:flex;gap:6px 24px;flex-wrap:wrap}dt,th{font-size:12px;color:#465d57}dd{margin:0;font-weight:600}
    a{color:#146558}.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse}td,th{padding:6px 8px;border-bottom:1px solid #d8dfd7;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#eef2e9}
    li{margin:4px 0}p,li,dt,dd{overflow-wrap:anywhere}.id{font-family:ui-monospace,monospace;font-size:.92em}footer{margin-top:28px;font-size:12px}td svg{display:block;max-width:100%;min-width:65px}
    @page{margin:15mm} @media print{body,main{background:white;color:#111}main{width:100%;padding:0;font-size:10pt}.scroll{overflow:visible}thead{display:table-header-group}tr,.decision,dl>div{break-inside:avoid}h1{font-size:23pt}h2{font-size:15pt}a{color:inherit}section{margin-top:12px}}
    @media(max-width:600px){main{padding:16px}h1{font-size:29px}}
  `;
  function render(brief, options, assessment) {
    if (!brief?.site || !assessment) throw new Error('Select a site and run a field assessment first.');
    const title = options.siteName?.trim() || 'Selected field site';
    const date = new Date().toISOString();
    const measurements = assessment.measurements || [];
    const records = brief.records || [];
    const info = [
      ['Latitude / longitude (WGS84)', number(brief.site.latitude, 5) + '°, ' + number(brief.site.longitude, 5) + '°'],
      ['Search radius', number(brief.radius_km, 2) + ' km'],
      ['Commodity', options.commodity || 'Unspecified'],
      ['Measurement column', options.column || 'Unspecified'],
      ['User screening threshold', options.threshold == null || String(options.threshold).trim() === '' ? 'Unspecified' : (String(options.threshold) + ' ' + (options.unit || '')).trim()],
      ...(options.thresholdBasis ? [['Threshold basis', options.thresholdBasis]] : []),
      ['Ontario inventory snapshot', brief.snapshot || brief.coverage?.inventory_date || 'Unknown']
    ];
    const grouped = new Map();
    for (const r of records) {
      const name = String(r.layer || r.category || 'Unclassified');
      if (!grouped.has(name)) grouped.set(name, []);
      grouped.get(name).push(r);
    }
    const evidence = [];
    for (const [group, rows] of grouped) {
      evidence.push('<h3>' + escape(group) + ' (' + rows.length + ')</h3>' +
        table(['Record ID','Name','Distance (km)','Source'], rows.map(r => [
          '<span class="id">' + escape(r.id) + '</span>', escape(r.name), number(r.km, 3),
          externalLink(r.source || 'Source document', r.url)
        ])));
    }
    const coverage = brief.coverage?.status ? '<p>' + escape(brief.coverage.status) + '</p>' : '';
    const mapUnits = (brief.global_geology || []).map(r=>[
      escape(r.name),escape(r.age),escape(r.scale),externalLink('Map '+r.map_id+' / source '+r.source_id, r.source)
    ]);
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
      escape(title) + ' | Field assessment</title><style>' + css + '</style></head><body><main><header><p>Ontario Mineral Atlas · Field follow-up assessment</p><h1>' +
      escape(title) + '</h1><p>Report generated ' + escape(date) + ' (UTC)</p>' + metadata(info) + '</header><section class="decision"><h2>' +
      escape(assessment.verdict || 'Assessment pending') + '</h2><p>' + escape(assessment.rationale) + '</p></section>' +
      section('Field evidence', list(assessment.findings)) +
      section('Recommended next work',list(assessment.nextSteps,true)) +
      section('Field follow-up notes',list(options.fieldNotes)) +
      section('Screening limits',list(assessment.limitations)) +
      section('Measurements against the screening threshold',measurementChart(measurements, options)) +
      section('Field measurement register',measurementRegister(measurements, records)) + section('Geological context',coverage + list(brief.interpretation) +
        table(['Mapped unit','Age','Scale','Map reference'],mapUnits)) +
      section('Project report files attached to the session',list(brief.project_reports)) +
      section('Evidence by layer',evidence.join('') || '<p>No vector records in the loaded search area.</p>') +
      '<footer>Ontario Geological Survey data · <a href="https://www.ontario.ca/page/open-government-licence-ontario">Open Government Licence – Ontario</a>. Imported measurements retain their source identifiers.</footer></main></body></html>';
  }
  function download(brief, options, assessment) {
    const html = render(brief, options, assessment);
    const slug = String(options.siteName || 'selected-site').normalize('NFKD').replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'').slice(0,70).toLowerCase() || 'site';
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([html], {type:'text/html;charset=utf-8'}));
    link.href = url;
    link.download = 'field-assessment-' + slug + '-' + new Date().toISOString().slice(0,10) + '.html';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(url), 30000);
  }
  function print(brief, options, assessment) {
    const html = render(brief, options, assessment);
    const preview = window.open('', '_blank');
    if (!preview) throw new Error('Allow a report window, or download the HTML report and print it.');
    preview.opener = null;
    preview.document.open();
    preview.document.write(html);
    preview.document.close();
    preview.focus();
    preview.print();
  }
  window.FieldReports = Object.freeze({download, print});
})();
