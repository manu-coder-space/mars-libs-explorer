# Marathon lake-sediment field samples, Ontario

`marathon-lake-sediment.csv` contains seven lake-sediment grab samples collected in summer 1987. The subset includes every routine regional sample (replicate status `00`) in NTS sheet 042D within 3.0 km of 48.800000° N, 86.375000° W. Distances were measured on the WGS84 ellipsoid. The selection uses location and sample role, independent of the measured concentrations.

## Reproduce the assessment

Import the CSV as **Geochemistry**, select the coordinates and radius above, and screen `Zn_ppm` against **188 ppm**. That is the published 75th percentile for zinc from the Marathon survey’s analytical package 435, suite 455. Its 82 analyses include repeat measurements and overlap with these samples. It provides a regional comparison for this method and sediment fraction. Establish a locally appropriate comparator for any new project. [Survey metadata and analytical percentiles](https://geochem.nrcan.gc.ca/cdogs/content/svy_ext/svy210215_e.ext.htm)

| Field sample | Zn (ppm) | Cu (ppm) | Ni (ppm) | Zn screen |
| --- | ---: | ---: | ---: | --- |
| 871040 | 160 | 32 | 4 | Below 188 ppm |
| 871044 | 302 | 55 | 16 | Exclude pending field contamination-code review |
| 871048 | 119 | 13 | 7 | Below 188 ppm |
| 871049 | 128 | 18 | 6 | Below 188 ppm |
| 871050 | 296 | 128 | 25 | Above 188 ppm |
| 871051 | 164 | 44 | 22 | Below 188 ppm |
| 871076 | 115 | 20 | 6 | Below 188 ppm |

**Verify the anomaly first.** One of six comparable samples exceeds the zinc screen. Sample 871050 is at 48.8070868° N, 86.3778679° W. Repeat the sampling there and compare neighbouring lake catchments with similar geology before interpreting the source. The measurements characterize lake sediment. Locating mineralization in bedrock would require additional field evidence.

## Provenance and quality

- Friske, P.W.B., McCurdy, M.W., and Cook, S.J. (1990). *National Geochemical Reconnaissance lake sediment and water infill data: four areas in northwestern Ontario (parts of NTS 42D, 42E, 52B and 52H).* Geological Survey of Canada, Open File 2026. [Publication record](https://geochem.nrcan.gc.ca/cdogs/content/pub/pub00141_e.htm)
- IDs, coordinates and results come from the Geological Survey of Canada CDoGS analytical workbook `svy210215_pkg_0435c.xlsx`. Filter column `Lab_Sample_Identifier` to map sheet `042D` and replicate status `00`. The workbook retains original analytical qualifiers. The three result columns were also checked against columns 16, 18 and 15, respectively, of the original `042D.NGR` release (numbered starting at 1). [Workbook](https://geochem.nrcan.gc.ca/ftp/data/raw_data/svy/svy210215_pkg_0435c.xlsx) · [Original digital data, including field metadata and code definitions](https://geochem.nrcan.gc.ca/ftp/data/publications/pub_00141/of_2026.zip)
- Bondar Clegg analysed the <177 µm sediment fraction by flame atomic absorption after the NGR nitric/hydrochloric acid digestion. The determination limit for each of Cu, Ni and Zn was 2 ppm. [Suite and methods](https://geochem.nrcan.gc.ca/cdogs/content/sui/sui00455_e.htm) · [Zn method](https://geochem.nrcan.gc.ca/cdogs/content/mth/mth02181_e.htm)
- The original field contamination entry for 871044 is `Cp`. The accompanying `OF2026.DOS` legend gives `Ca` for camp and does not define `Cp`. The CSV preserves the code and flags this sample for review. The other six records have `*`, the source's missing-data marker. No determination of cleanliness can be made from those entries. [Original digital data](https://geochem.nrcan.gc.ca/ftp/data/publications/pub_00141/of_2026.zip)
- Coordinates were taken from `Longitude_NAD83` and `Latitude_NAD83` and transformed to EPSG:4326 using EPSG operation 1188, NAD83 to WGS 84 (1). This operation leaves the numeric coordinates unchanged in this region and has a stated 4 m accuracy. The source locations were digitized from field maps. Displayed decimals do not indicate field positional accuracy.
