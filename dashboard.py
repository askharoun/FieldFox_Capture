"""Local FieldFox CSV replay dashboard. Run: python dashboard.py"""

import csv
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


HERE = Path(__file__).resolve().parent


def read_sweep(path):
    points = []
    metadata = {}
    with path.open(encoding="utf-8-sig", newline="") as source:
        for row in csv.reader(source):
            if not row:
                continue
            first = row[0].strip()
            if first.startswith("! TIMESTAMP "):
                metadata["timestamp"] = ",".join(row).removeprefix("! TIMESTAMP ")
            elif first.startswith("!  ResolutionBW "):
                metadata["rbw_hz"] = float(first.removeprefix("!  ResolutionBW "))
            elif first.startswith("!  RF Attenuation "):
                metadata["attenuation_db"] = float(first.removeprefix("!  RF Attenuation "))
            elif first.startswith("! DATA UNIT "):
                metadata["unit"] = first.removeprefix("! DATA UNIT ")
            elif len(row) >= 2:
                try:
                    points.append([float(row[0]) / 1e6, float(row[1])])
                except ValueError:
                    pass
    if len(points) < 2 or any(points[i][0] >= points[i + 1][0] for i in range(len(points) - 1)):
        raise ValueError(f"Invalid frequency sweep: {path.name}")
    return {"name": path.name, "points": points, **metadata}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/api/sweeps":
            sweeps = []
            errors = []
            for path in sorted(HERE.glob("FieldFox_*.csv")):
                try:
                    sweeps.append(read_sweep(path))
                except (OSError, ValueError) as exc:
                    errors.append(str(exc))
            self.respond(json.dumps({"sweeps": sweeps, "errors": errors}).encode(), "application/json")
        elif self.path in ("/", "/dashboard.html"):
            self.respond((HERE / "dashboard.html").read_bytes(), "text/html; charset=utf-8")
        else:
            self.send_error(404)

    def respond(self, body, content_type):
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--check", action="store_true", help="validate and summarize local captures")
    args = parser.parse_args()
    if args.check:
        files = sorted(HERE.glob("FieldFox_*.csv"))
        assert files, "No FieldFox CSV files found"
        for file in files:
            sweep = read_sweep(file)
            assert len(sweep["points"]) >= 2
            print(f'{file.name}: {len(sweep["points"])} points')
    else:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
        print(f"FieldFox dashboard: http://127.0.0.1:{args.port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.server_close()
