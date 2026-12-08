"""Run the actual API against an isolated fixture library and a replayed SCPI transport."""
import os
import shutil
import sys
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
import uvicorn

root = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root))
from engine import parse
import visualize_live


@contextmanager
def recorded_transport(host):
    if host != "127.0.0.1":
        raise ConnectionError("Isolated test transport disconnected")
    paths = sorted(root.glob("FieldFox_20261202*.csv"))
    sweep = parse(paths[0].read_bytes(), paths[0].name)
    responses = {"SENS:FREQ:START?":str(sweep["f"][0]), "SENS:FREQ:STOP?":str(sweep["f"][-1]),
                 "TRACE:DATA?":",".join(str(v) for v in sweep["p"])}
    yield responses.__getitem__, lambda command: None


if __name__ == "__main__":
    with TemporaryDirectory() as directory:
        for path in root.glob("FieldFox_20261202*.csv"):
            shutil.copyfile(path,Path(directory)/path.name)
        os.environ["FIELDFOX_DATA"]=directory
        visualize_live.connect=recorded_transport
        uvicorn.run("service:app",host="127.0.0.1",port=8765)

