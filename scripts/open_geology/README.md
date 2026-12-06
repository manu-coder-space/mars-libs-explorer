# Open geology analysis
Open **Mar-to-gis → Open geology analysis** for the archived numerical results. The scheduled data build regenerates them from the instrument manifests. The chemistry includes every non-calibration analysis point, including quality-flagged points. Pairwise missing values are excluded. SWIR band depth uses the global upper hull on the equally spaced published grid.

## Local assistant
From a clone of this repository with Python 3.12, activate a virtual environment and run:

    python -m pip install -r scripts/open_geology/requirements.txt
    ollama pull qwen3:8b
    python scripts/open_geology/serve.py --model qwen3:8b

Install and start Ollama on the same machine first. Open the URL printed by the server. Ask e.g. “Compare the available Gale instrument records for sol 46 and give their product IDs.” Four read-only tools expose the same chemistry and spectral results plus SuperCam medians by Jezero map unit and the Gale temporal comparison. Each question starts a fresh session. The published Pages site serves precomputed results; model inference uses the local server.

## Rebuild and upstream sources
Install Node.js, numpy, scipy and pandas (2.0+) then run `python scripts/open_geology/build.py` from the repository root. GeoAgent is pinned in requirements.txt. Numerical routines are isolated from the upstream desktop environments:

- PyGMI phull, Patrick Cole / Council for Geoscience. Function copied from [hyperspec.py](https://github.com/Patrick-Cole/pygmi/blob/c6d70a199b2e273fe874702e176070139cc810ec/pygmi/rsense/hyperspec.py). GPL terms in vendor/PyGMI-LICENSE.txt.
- EIS Toolkit correlation_matrix from [correlation_matrix.py](https://github.com/GispoCoding/eis_toolkit/blob/a445a513851683dca21a99c06e797961add50176/eis_toolkit/exploratory_analyses/correlation_matrix.py). Adapted for lightweight builds by omitting the plotting module and runtime type decorator and using standard exceptions and DataFrame.empty. EUPL terms in vendor/EIS-LICENSE.txt.
