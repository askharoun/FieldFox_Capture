"""Local capture library, hardware worker and analysis API."""
import asyncio
import csv
import ipaddress
import os
import numpy as np
import sqlite3
import subprocess
import sys
import threading
import time
from collections import deque
from contextlib import closing
from datetime import datetime
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from pydantic import BaseModel, ConfigDict, Field, model_validator

from engine import analyze, changes, ensemble, parse

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get("FIELDFOX_DATA", ROOT))
ARCHIVE = DATA / "recordings"
app = FastAPI(title="FieldFox RF measurement console")
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost","127.0.0.1","testserver"])
lock = threading.RLock()
stop = threading.Event()
worker = None
history = deque(maxlen=64)
state = dict(mode="DISCONNECTED", record=False, error="", rate=None, revision=0, total=0, saved=0, run_file="")


class Settings(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    threshold: float = Field(12, ge=0, le=100)
    k: float = Field(3, ge=0, le=20)
    direct_dbm: bool = False
    alpha: float = Field(.3, gt=0, le=1)
    low_hz: float = 0
    high_hz: float = 1e15
    meter_min: float = 0
    meter_max: float = 20

    @model_validator(mode="after")
    def limits(self):
        if self.low_hz >= self.high_hz or self.meter_min >= self.meter_max:
            raise ValueError("Lower limit must precede upper limit")
        return self


class Options(Settings):
    selected: str = ""
    reference: str = ""
    live: bool = False


class Source(BaseModel):
    transport: Literal["USB","Ethernet"]
    host: str = ""
    native: bool = False


class RunWindow(Settings):
    filename: str
    position: int = Field(1, ge=1)
    reference: str = ""


@app.middleware("http")
async def local_origin(request: Request, call_next):
    origin = request.headers.get("origin")
    if origin and urlsplit(origin).hostname not in ("localhost","127.0.0.1"):
        from fastapi.responses import JSONResponse
        return JSONResponse({"detail":"Local origins only"},403)
    return await call_next(request)


def files():
    return sorted([*DATA.glob("FieldFox_*.csv"), *ARCHIVE.glob("*.csv"),
                   *ARCHIVE.glob("Run_*.sqlite3")],key=lambda p:p.name)[-64:]


def read_capture(path):
    if path.stat().st_size > 8*1024**2:
        raise ValueError("Maximum capture size is 8 MiB")
    return parse(path.read_bytes(),path.name)


def read_run(path):
    with closing(sqlite3.connect(path)) as database:
        rows = database.execute(
            "SELECT run_index, name, payload FROM sweeps ORDER BY run_index DESC LIMIT 64"
        ).fetchall()
    for run_index, name, payload in reversed(rows):
        sweep = parse(payload, name)
        sweep["run_index"] = run_index
        yield sweep


@app.post("/api/analysis")
def analysis(options: Options):
    errors, library = [], {}
    if options.live:
        with lock:
            library.update((s["id"],s) for s in history)
    else:
        for path in files():
            try:
                sweeps = read_run(path) if path.suffix == ".sqlite3" else [read_capture(path)]
                for sweep in sweeps:
                    library.setdefault(sweep["id"], sweep)
            except (ValueError,OSError,csv.Error,sqlite3.DatabaseError) as exc:
                errors.append(f"{path.name}: {exc}")
        library = dict(sorted(library.items(), key=lambda item: item[1]["name"])[-64:])
    sweeps = [analyze(s,options) | {"run_index":s.get("run_index")} for s in library.values()]
    changes(sweeps)
    index = next((i for i,s in enumerate(sweeps) if s["id"]==(options.selected or (state.get("latest") if options.live else None))),len(sweeps)-1 if options.live else 0)
    return dict(sweeps=sweeps,index=index,group=ensemble(sweeps,index,options.reference,options.alpha) if sweeps else None,
                errors=errors, hardware=state.copy())


@app.get("/api/runs")
def runs():
    found = []
    for path in sorted(ARCHIVE.glob("Run_*.sqlite3"), reverse=True):
        try:
            with closing(sqlite3.connect(path)) as database:
                total = database.execute("SELECT COUNT(*) FROM sweeps").fetchone()[0]
            found.append(dict(filename=path.name, total=total))
        except sqlite3.DatabaseError:
            continue
    return found


@app.post("/api/run-window")
def run_window(options: RunWindow):
    filename = Path(options.filename).name
    if filename != options.filename or not filename.startswith("Run_") or not filename.endswith(".sqlite3"):
        raise HTTPException(422, "Choose a saved run")
    path = ARCHIVE / filename
    if not path.is_file():
        raise HTTPException(404, "Saved run not found")
    try:
        with closing(sqlite3.connect(path)) as database:
            total = database.execute("SELECT COUNT(*) FROM sweeps").fetchone()[0]
            if not total:
                raise HTTPException(404, "Saved run is empty")
            position = min(options.position, total)
            first = max(1, min(position - 32, total - 63))
            rows = database.execute(
                "SELECT run_index, name, payload FROM sweeps ORDER BY revision LIMIT 64 OFFSET ?",
                (first - 1,),
            ).fetchall()
    except sqlite3.DatabaseError as exc:
        raise HTTPException(422, "Saved run cannot be read") from exc
    sweeps = [analyze(parse(payload, name), options) | {"run_index":run_index}
              for run_index, name, payload in rows]
    changes(sweeps)
    index = position - first
    return dict(sweeps=sweeps, index=index,
                group=ensemble(sweeps, index, options.reference, options.alpha),
                errors=[], hardware=state.copy(),
                archive=dict(filename=filename, total=total, first=first))


@app.post("/api/import")
async def upload(request: Request):
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data)>8*1024**2:
            raise HTTPException(413,"Maximum capture size is 8 MiB")
    name = Path(request.headers.get("x-name","import.csv")).name
    try:
        sweep = parse(bytes(data),name)
    except (ValueError,csv.Error) as exc:
        raise HTTPException(422,str(exc)) from exc
    ARCHIVE.mkdir(exist_ok=True)
    dest = ARCHIVE / ("Import_"+sweep["id"]+".csv")
    try:
        with dest.open("xb") as out:
            out.write(data)
    except FileExistsError:
        pass
    return {"id":sweep["id"]}


@app.post("/api/calibrate")
def calibrate():
    with lock:
        if state["mode"] != "LIVE":
            raise HTTPException(409, "Start acquisition first")
        state["calibration"] = "Sampling background"
        state["calibration_epoch"] = state.get("calibration_epoch", 0) + 1
    return {"requested": True}


def acquire(source):
    from tempfile import TemporaryDirectory
    from visualize_live import connect
    from contextlib import nullcontext
    run_path = ARCHIVE / datetime.now().strftime("Run_%Y%m%d_%H%M%S_%f.sqlite3")
    database = None
    with TemporaryDirectory() as folder:
        try:
            context = connect(source.host, binary=True) if source.transport=="Ethernet" else nullcontext()
            with context as session:
                last = time.monotonic()
                recorded_revisions = set()
                epoch = None
                grid = None
                background = None
                recent_power = deque(maxlen=4)
                samples = 0
                while not stop.is_set():
                    if session:
                        query,_ = session
                        start,end = [float(query(f"SENS:FREQ:{key}?")) for key in ("START","STOP")]
                        trace = query("TRACE:DATA?")
                        values = trace.split(",") if isinstance(trace, str) else trace
                        if len(values)<2:
                            raise ValueError("Incomplete instrument trace")
                        payload = ("frequency_Hz,trace_value\n"+"".join(
                            f"{start+(end-start)*j/(len(values)-1)},{v}\n" for j,v in enumerate(values))).encode()
                    else:
                        cmd = [sys.executable,str(ROOT/"capture_fieldfox.py"),"--output-dir",folder]
                        if not source.native:
                            cmd.append("--direct")
                        result = subprocess.run(cmd,capture_output=True,text=True,timeout=125)
                        if result.returncode:
                            raise RuntimeError(result.stderr.strip() or "USB capture failed")
                        temp = next(Path(folder).glob("*.csv"))
                        payload = temp.read_bytes()
                        temp.unlink()
                    name = datetime.now().strftime("FieldFox_%Y%m%d_%H%M%S_%f.csv")
                    sweep = parse(payload,name)
                    # A repeated instrument trace can be the same held measurement.
                    with lock:
                        if stop.is_set():
                            break
                        existing = history[-1] if history and history[-1]["id"] == sweep["id"] else None
                        is_new = existing is None
                        if is_new:
                            sweep["revision"] = state["revision"] + 1
                            sweep["run_index"] = state["total"] + 1
                            if state.get("calibration"):
                                if epoch != state["calibration_epoch"] or not np.array_equal(grid, sweep["f"]):
                                    epoch = state["calibration_epoch"]
                                    grid = sweep["f"].copy()
                                    background = np.zeros_like(grid)
                                    recent_power.clear()
                                    samples = 0
                                power = 10 ** (sweep["p"] / 10)
                                if samples < 32:
                                    background += power / 32
                                    samples += 1
                                    state["calibration"] = f"Sampling background {samples}/32"
                                else:
                                    recent_power.append(power)
                                    state["calibration"] = "Calibrated"
                                    sweep["calibration"] = (10*np.log10(background), 10*np.log10(np.mean(recent_power, axis=0)))
                            history.append(sweep)
                            state['latest'] = sweep['id']
                        recorded = sweep if is_new else existing
                        if state["record"] and recorded and recorded["revision"] not in recorded_revisions:
                            if database is None:
                                ARCHIVE.mkdir(exist_ok=True)
                                database = sqlite3.connect(run_path)
                                database.execute("CREATE TABLE sweeps (revision INTEGER PRIMARY KEY, run_index INTEGER NOT NULL, name TEXT NOT NULL, payload BLOB NOT NULL)")
                                database.commit()
                                state["run_file"] = str(run_path)
                            database.execute(
                                "INSERT INTO sweeps (revision, run_index, name, payload) VALUES (?, ?, ?, ?)",
                                (recorded["revision"], recorded["run_index"], recorded["name"], payload),
                            )
                            database.commit()
                            recorded_revisions.add(recorded["revision"])
                            state["saved"] += 1
                        if is_new:
                            now = time.monotonic()
                            state.update(mode="LIVE",rate=1/max(1e-6,now-last),revision=sweep["revision"],total=sweep["run_index"])
                            last = now
                    stop.wait(.02 if session else .2)
        except Exception as exc:
            with lock:
                state["error"] = str(exc)
        finally:
            if database is not None:
                database.close()
            with lock:
                state.update(mode="DISCONNECTED",record=False,rate=None)


@app.post("/api/connect")
def start(source: Source):
    global worker
    if source.transport=="Ethernet":
        try:
            ip = ipaddress.ip_address(source.host)
            if not ip.is_private:
                raise ValueError()
        except ValueError:
            raise HTTPException(422,"Enter the instrument LAN IP address")
    with lock:
        if worker and worker.is_alive():
            raise HTTPException(409,"Capture session is already active")
        stop.clear()
        history.clear()
        state.update(mode="CONNECTING",calibration="",error="",record=False,total=0,saved=0,run_file="")
        worker = threading.Thread(target=acquire,args=(source,),daemon=True)
        worker.start()
    return state.copy()


@app.post("/api/disconnect")
def disconnect():
    stop.set()
    return {"requested":True}


@app.post("/api/record")
def record(enabled: bool):
    with lock:
        if state["mode"]!="LIVE":
            raise HTTPException(409,"Connect an instrument to record")
        state["record"] = enabled
    return state.copy()


@app.websocket("/events")
async def events(ws: WebSocket):
    if urlsplit(ws.headers.get("origin","")).hostname not in ("127.0.0.1","localhost"):
        await ws.close(code=1008)
        return
    await ws.accept()
    last = None
    try:
        while True:
            stamps = [(str(p),p.stat().st_mtime_ns) for p in files() if p.exists()]
            key = (stamps,state.copy())
            if key!=last:
                await ws.send_json(state.copy())
                last = key
            try:
                message = await asyncio.wait_for(ws.receive(), timeout=.1)
                if message["type"] == "websocket.disconnect":
                    return
            except asyncio.TimeoutError:
                pass
    except (WebSocketDisconnect,RuntimeError,OSError):
        pass


@app.websocket("/live")
async def live_stream(ws: WebSocket):
    if urlsplit(ws.headers.get("origin","")).hostname not in ("127.0.0.1","localhost"):
        await ws.close(code=1008)
        return
    await ws.accept()
    try:
        request = await ws.receive_json()
        options = Options.model_validate(request["options"])
        after = int(request.get("after", 0))
        if after < 0:
            raise ValueError("Invalid live revision")
    except (KeyError, TypeError, ValueError):
        await ws.close(code=1008)
        return
    latest_only = request.get("latest") is True
    include_matrix = request.get("matrix", True) is not False
    analyzed = deque(maxlen=64)
    last_hardware = None
    group = None
    try:
        while True:
            with lock:
                available = list(history)
                hardware = state.copy()
            pending = [s for s in available if s["revision"] > after]
            if pending:
                sweep = pending[-1] if latest_only else pending[0]
                reset = after < available[0]["revision"] - 1 or sweep["run_index"] == 1
                if reset:
                    analyzed.clear()
                item = analyze(sweep, options) | {"run_index": sweep["run_index"]}
                changes([analyzed[-1], item] if analyzed else [item])
                analyzed.append(item)
                index = next((i for i, s in enumerate(analyzed) if s["id"] == options.selected), len(analyzed)-1)
                group = ensemble(analyzed, index, options.reference, options.alpha, include_matrix)
                after = sweep["revision"]
                await ws.send_json(dict(revision=after, sweep=item, group=group, reset=reset,
                    hardware={**hardware, "revision":after, "total":sweep["run_index"], "latest":sweep["id"]}))
                last_hardware = hardware
            elif hardware != last_hardware:
                await ws.send_json(dict(revision=after, sweep=None, group=group, hardware=hardware))
                last_hardware = hardware
            try:
                message = await asyncio.wait_for(ws.receive(), timeout=.005)
                if message["type"] == "websocket.disconnect":
                    return
            except asyncio.TimeoutError:
                pass
    except (WebSocketDisconnect, RuntimeError, OSError):
        pass

