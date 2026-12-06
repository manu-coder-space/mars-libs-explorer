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
