# Field Atlas · Earth exploration
Open [the public workspace](https://manu-coder-space.github.io/mars-libs-explorer/earth-exploration/). The Earth application has its own WGS84 coordinates, dataset, measurements, and interface. The site shares the existing Pages deployment with Mars-to-GIS.

Click a location, choose a search radius, examine the intersecting evidence, and export a JSON interpretation. Visibility switches affect drawing only. The evidence register contains full source attributes in the export and displays the first 100 search matches. Distance to a drill collar is horizontal distance to the surface collar. The starter archive is a bounded extract around Timmins, Ontario.

## Worldwide project data
Import GeoJSON features in longitude/latitude or a UTF-8 CSV with longitude and latitude (or lon and lat). Include sample IDs, values, original units, preparation and source information as columns. Lines and polygons support faults, geologic maps and survey footprints. For geophysical grids, imagery and mineral maps, use north-up EPSG:4326 pixel-area GeoTIFFs; the site samples the first band at the clicked location. Resample projected rasters before import. Text and Markdown reports are project context; local inference receives the first 2,500 characters of up to four reports. Files are session-local. Save the evidence export before closing the page. Raw spectral peak fitting, PDF OCR, drillhole desurveying and reserve estimation are outside the current implementation.

## Run local AI
Start Ollama on your machine, download a model, and run from the repository root:

    ollama pull qwen3:8b
    python scripts/earth_exploration/serve.py --model qwen3:8b

Open the printed URL. The question, up to three nearest records per layer, the numerical site summary, and report excerpts are sent to the local Ollama service. Public Pages provides deterministic site interpretations without model downloads.

## Rebuild the Ontario example
Run `python scripts/earth_exploration/build.py`. The builder retrieves all intersecting IDs before downloading features in batches, verifies each batch, retains original attributes, and simplifies geometry at the server for regional display. Source and bounding coordinates are embedded in the compressed archive. Generalized boundaries and overlapping source scales require field verification. Vendor licenses are under dist/earth-exploration/vendor.

## Learning from project measurements
In **Learn from labelled samples**, load a CSV with unique id, group, label and named numeric predictors. Use consistent units across rows. Define groups by separate spatial blocks or campaigns before looking at outcomes. Hold out entire groups to limit spatial or campaign leakage. The transparent nearest-centroid baseline fits its standardization and class means inside each training fold. Review balanced accuracy, positive and negative recall, and the individual held-out predictions before using the final fit to rank unlabelled candidates. Complete-case, finite predictors are required. The user supplies labels and measurement features; reserve estimates, calibrated probabilities, automatic deposit discovery, and worldwide training labels are outside the scope of this model.

## Ontario overview
The opening map includes the Ontario Mineral Inventory for all nine reporting districts. Run `python scripts/earth_exploration/province.py` to refresh the locally searchable snapshot. Commodity colours are display groups; every occurrence keeps its reported commodities. Choosing a district fits the map to that district's recorded occurrences rather than a jurisdictional boundary.

Selecting a site queries the provincial survey service by envelope for drill collars, assessment footprints, fault lines, dikes, bedrock and Quaternary geology. The site analysis then uses its selected radius. Availability and geological coverage vary by layer. The Timmins extract supplies a local fallback within its footprint. Source failures are recorded in the exported coverage object. The Ontario outline is for orientation.

## Assess a field site and create a report

Choose **Assess site** and **Import field samples**. Supply a UTF-8 CSV with WGS84 decimal-degree `longitude`, `latitude`, a stable `sample_id` and measurement columns such as `Zn_ppm`, or a Point GeoJSON with the same attributes. Use the original result strings, including detection-limit qualifiers. Include `sample_medium`, `analytical_method` (or `method`), and available quality metadata such as `qa_flag`, `qualifier` and `sample_role`. Analyte-specific units and qualifiers can be recorded with `<column>_unit` and `<column>_qualifier`. The assessor recognises these fields when screening. Keep a copy of the original lab and field sheets.

Choose the area and radius, then the analyte column and its reported unit. With no threshold the tool gives a descriptive summary. A positive screening threshold and its source let a geologist reproduce a follow-up decision. Use a comparator appropriate to the material and analytical method. The report shows individual results and exclusions, coverage gaps, and the next field checks. Coordinate groups are distinct mapped locations; spatial independence and representativeness still need geological review. Use **Download HTML report** to retain a portable copy or **Print / save PDF** for a printable version. Field interpretation operates locally in the browser. Ontario survey queries send the selected area to the public survey service.

**Load public field example** loads seven Geological Survey of Canada lake-sediment sites in a 3 km area near Marathon, Ontario. The example applies the same survey’s published zinc 75th percentile and retains the original field contamination flag. See the [data and preparation notes](../../dist/earth-exploration/examples/README.md), [original survey](https://geochem.nrcan.gc.ca/cdogs/content/svy_ext/svy210215_e.ext.htm) and [example report](../../dist/earth-exploration/examples/marathon-field-assessment.pdf). Run the assessment checks with `node scripts/earth_exploration/test_assessment.cjs`.
