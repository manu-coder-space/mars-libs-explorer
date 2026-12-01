#!/usr/bin/env python3
"""Regression checks for sol semantics, original qualifiers, and source provenance."""
import csv
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from xml.sax.saxutils import escape
import build_gale_fusion as fusion


class GaleContextTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.archive = self.root / 'Mar-to-gis/archive-data'
        self.manifests = {'apxs': [], 'chemin': []}
        self.apxs = self.product('apxs', 'apxs.csv',
            ['Sol','Target','Quality','Duplicate_measurement','SiO2_pct','SiO2_err','FeO_pct','FeO_err'],
            [['1','Target A','Low','Duplicate','<0.2','n/a','8.00','0.25']], 1, 'APXS source table')
        self.product('chemin', 'mineral_p1.csv', ['MINERAL','PERCENT','ERROR'],
            [['ANDESINE','40.0','2.5'],['TRACE','<1','not reported']], 2,
            'Table-specific basis: crystalline phases only.')
        self.product('chemin', 'mineral_p2.csv', ['MINERAL','PERCENT','ERROR'],
            [['ANDESINE','41.0','2.4']], 2, 'Reprocessed table, retained separately.')
        self.write_manifests()
        data = self.root / 'data'
        data.mkdir()
        points = [
            {'id':'science-sam-only','sol':99,'oxides':{'SiO2':47},'location':{'lat':-4.7,'lon':137.4}},
            {'id':'calibration-sam-only','sol':99,'is_calibration':True,'oxides':{'SiO2':999}},
            {'id':'ordinary-apxs','sol':1,'oxides':{'SiO2':49}},
        ]
        chunk = data / 'points.json'
        chunk.write_text(json.dumps(points))
        (data / 'chemcam.json').write_text(json.dumps({
            'point_files':['data/points.json'],
            'packaging':{'chunks':[{'file':'data/points.json','sha256':fusion.digest(chunk)}]}
        }))
        (data / 'spectroscopy.json').write_text(json.dumps({'observations':[
            {'id':'sam-collection','mission_key':'chemcam','method':'SAM GC-MS','sol':99,
             'sol_kind':'sample_collection','target':'Sample A','summary':'Published result'},
            {'id':'sam-experiment','mission_key':'chemcam','method':'SAM GC-MS','sol':1,
             'sol_kind':'SAM_experiment','target':'Sample B','summary':'Published result'},
        ]}))
        self.patches = [patch.object(fusion,'DIST',self.root), patch.object(fusion,'ARCH',self.archive)]
        for item in self.patches:item.start()

    def tearDown(self):
        for item in self.patches:item.stop()
        self.temp.cleanup()

    def product(self, group, name, fields, rows, sol, description):
        folder = self.archive / group
        folder.mkdir(parents=True,exist_ok=True)
        path = folder / name
        with path.open('w',newline='') as stream:
            writer=csv.writer(stream);writer.writerow(fields);writer.writerows(rows)
        label = path.with_suffix('.xml')
        columns = ''.join(f'<Field_Delimited><name>{escape(f)}</name><description>Field {escape(f)}</description></Field_Delimited>' for f in fields)
        label.write_text(f'''<Product_Observational xmlns="http://pds.nasa.gov/pds4/pds/v1">
          <Identification_Area><logical_identifier>urn:test:{name}</logical_identifier><version_id>1.2</version_id></Identification_Area>
          <Observation_Area><sol_number>{sol}</sol_number><description>{'Irrelevant long description. ' * 20}</description></Observation_Area>
          <File_Area_Observational><File><file_name>{name}</file_name></File><Table_Delimited>
          <description>{escape(description)}</description><records>{len(rows)}</records>
          <Record_Delimited>{columns}</Record_Delimited></Table_Delimited></File_Area_Observational>
          </Product_Observational>''')
        product={'file':name,'label':label.name,'mission':'Curiosity','source':'https://example.org/'+name,
                 'label_source':'https://example.org/'+label.name,'sha256':fusion.digest(path),
                 'label_sha256':fusion.digest(label),'encoding':'utf-8'}
        self.manifests[group].append(product)
        return product

    def write_manifests(self):
        for group,products in self.manifests.items():
            (self.archive/group/'manifest.json').write_text(json.dumps({'products':products}))

    def test_sam_only_sol_includes_science_libs_and_keeps_date_basis(self):
        output=fusion.build();fusion.validate(output)
        by_sol={row['sol']:row for row in output['sols']}
        self.assertEqual(by_sol[99]['chemcam']['ids'],['science-sam-only'])
        self.assertEqual(by_sol[99]['chemcam']['oxides']['SiO2']['median'],47)
        self.assertEqual(by_sol[99]['sam'][0]['sol_kind'],'sample_collection')
        self.assertEqual(by_sol[1]['sam'][0]['sol_kind'],'SAM_experiment')

    def test_qualifiers_duplicates_and_processing_variants_survive(self):
        output=fusion.build()
        by_sol={row['sol']:row for row in output['sols']}
        apxs=by_sol[1]['apxs'][0]
        self.assertEqual(apxs['quality'],'Low')
        self.assertEqual(apxs['duplicate_measurement'],'Duplicate')
        self.assertIsNone(apxs['oxides']['SiO2'])
        self.assertEqual(apxs['source_columns']['SiO2_pct'],'<0.2')
        self.assertEqual(apxs['source_columns']['SiO2_err'],'n/a')
        self.assertEqual(apxs['oxides']['FeOT'],8)
        self.assertEqual(len(by_sol[2]['chemin']),2)
        first=by_sol[2]['chemin'][0]
        self.assertEqual(first['description'],'Table-specific basis: crystalline phases only.')
        self.assertEqual(first['version_id'],'1.2')
        self.assertEqual(first['minerals'][1]['source_columns']['PERCENT'],'<1')
        self.assertIsNone(first['minerals'][1]['reported_percent'])

    def test_missing_required_archive_fails(self):
        (self.archive/'chemin/manifest.json').unlink()
        with self.assertRaisesRegex(ValueError,'Required validated archive manifest'):
            fusion.build()

    def test_changed_source_or_chunk_fails(self):
        (self.archive/'apxs'/self.apxs['file']).write_text('changed')
        with self.assertRaisesRegex(ValueError,'Archive hash mismatch'):
            fusion.build()

    def test_changed_chemcam_chunk_fails(self):
        (self.root/'data/points.json').write_text('[]')
        with self.assertRaisesRegex(ValueError,'ChemCam chunk hash mismatch'):
            fusion.build()

    def test_missing_sam_sol_basis_fails(self):
        path=self.root/'data/spectroscopy.json'
        content=json.loads(path.read_text());del content['observations'][0]['sol_kind']
        path.write_text(json.dumps(content))
        with self.assertRaisesRegex(ValueError,'SAM evidence requires a sol and its basis'):
            fusion.build()


if __name__=='__main__':
    unittest.main()
