// Use the same planetary polygon lookup as the interactive map.
const fs = require('node:fs');
const path = require('node:path');
const spatial = require('../../dist/Mar-to-gis/analysis.js');
const root = path.resolve(__dirname, '../../dist');
const read = filename => JSON.parse(fs.readFileSync(path.join(root, filename), 'utf8'));
const map = read('data/geology/jezero-units.geojson');
const manifest = read('data/supercam.json');
const groups = new Map();
for (const chunk of manifest.point_files) {
  for (const point of read(chunk)) {
    if (point.is_calibration) continue;
    const props = spatial.classify(point.location?.lon, point.location?.lat, map)?.properties;
    const code = props?.code ?? 'unmapped';
    if (!groups.has(code)) groups.set(code, {
      name: props?.name ?? 'No mapped unit at rover proxy', points: 0, sequences: new Set(), oxides: {}, example_ids: []
    });
    const group = groups.get(code);
    group.points++;
    group.sequences.add(point.sequence);
    if (group.example_ids.length < 3) group.example_ids.push(point.id);
    for (const oxide of manifest.oxides) {
      const value = point.oxides[oxide];
      if (Number.isFinite(value)) (group.oxides[oxide] ??= []).push(value);
    }
  }
}
for (const group of groups.values()) {
  group.sequences = group.sequences.size;
  for (const [oxide, values] of Object.entries(group.oxides)) {
    group.oxides[oxide] = {n: values.length, median_wt_pct: spatial.median(values)};
  }
}
console.log(JSON.stringify(Object.fromEntries(groups)));
