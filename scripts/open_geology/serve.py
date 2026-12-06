"""Serve Mars-to-GIS with a local Ollama-backed OpenGeoAgent."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path

from geoagent import GeoAgentContext, create_agent
from strands import tool

DIST = Path(__file__).resolve().parents[2] / "dist"
GIS = DIST / "Mar-to-gis"


def evidence_tools():
    evidence = json.loads((GIS / "open-geology.json").read_text())
    gale = json.loads((GIS / "gale-fusion.json").read_text())
    sols = {s["sol"]: s for s in gale["sols"]}

    @tool
    def oxide_pairs(instrument: str) -> dict:
        """Read pairwise oxide Spearman correlations and valid analysis-point counts for chemcam or supercam."""
        return evidence["chemistry"].get(instrument.lower(), {"available": list(evidence["chemistry"])})

    @tool
    def zhurong_absorptions() -> dict:
        """Read continuum-removed SWIR deepest absorption wavelengths and depths with target IDs and source."""
        return evidence["swir"]

    @tool
    def gale_sol(sol: int) -> dict:
        """Read cross-instrument Gale observations for a sol. Use -1 to list available sols."""
        if sol not in sols:
            return {"available_sols": sorted(sols)}
        return {"association": gale["association"], "record": sols[sol], "source": "gale-fusion.json"}

    @tool
    def jezero_mapped_units() -> dict:
        """Compare SuperCam oxide medians by SIM 3464 geological unit at the rover proxy, with sample counts and example record IDs."""
        return {"sources": ["data/supercam.json", "data/geology/jezero-units.geojson"],
                "basis": "Rover position at acquisition; remote laser targets may lie in a different unit.",
                "units": evidence["jezero"]}

    return [oxide_pairs, zhurong_absorptions, gale_sol, jezero_mapped_units]


class Handler(SimpleHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/api/interpret":
            return self.send_error(404)
        origin = f"http://127.0.0.1:{self.server.server_port}"
        if self.headers.get("Origin") != origin or self.headers.get("Host") != origin[7:]:
            return self.send_error(403)
        try:
            length = int(self.headers.get("Content-Length", 0))
            if not 0 < length <= 12000:
                return self.send_error(413)
            question = json.loads(self.rfile.read(length))["question"]
            if not isinstance(question, str) or not question.strip():
                return self.send_error(400)
        except (KeyError, ValueError, TypeError):
            return self.send_error(400)
        try:
            agent = create_agent(provider="ollama", model_id=self.server.model_id,
                                 tools=self.server.mars_tools, context=GeoAgentContext(metadata={
                                     "system_prompt": "Use Mars evidence tools for factual answers. Cite source files and IDs. "
                                     "Same sol does not establish a shared rock. Oxide correlations and SWIR minima "
                                     "alone cannot identify a mineral. State missing evidence."
                                 }))
            result = agent.chat(question)
            if not result.success:
                raise RuntimeError(result.error_message)
            status, body = 200, {"answer": result.answer_text, "tools": result.executed_tools}
        except Exception as exc:
            self.log_error("GeoAgent request failed: %s", exc)
            status, body = 503, {"error": "Local inference unavailable. Check the Ollama service, installed model and server log."}
        payload = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", required=True, help="Installed tool-capable Ollama model name")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), partial(Handler, directory=str(DIST))) as server:
        server.model_id = args.model
        server.mars_tools = evidence_tools()
        print(f"http://127.0.0.1:{server.server_port}/Mar-to-gis/open-geology.html", flush=True)
        server.serve_forever()
