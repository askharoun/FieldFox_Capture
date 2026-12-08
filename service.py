"""Local capture library, hardware worker and analysis API."""
import asyncio
import csv
import ipaddress
import os
import subprocess
import sys
import threading
import time
from collections import deque
from datetime import datetime
from functools import lru_cache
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
state = dict(mode="DISCONNECTED", record=False, error="", rate=None, revision=0)


class Settings(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    threshold: float = Field(10, ge=0, le=100)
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


@app.middleware("http")
async def local_origin(request: Request, call_next):
    origin = request.headers.get("origin")
    if origin and urlsplit(origin).hostname not in ("localhost","127.0.0.1"):
        from fastapi.responses import JSONResponse
        return JSONResponse({"detail":"Local origins only"},403)
    return await call_next(request)


def files():
    return sorted([*DATA.glob("FieldFox_*.csv"), *ARCHIVE.glob("*.csv")],key=lambda p:p.name)[-64:]


@lru_cache(maxsize=64)
def cached(path, modified, size):
    if size > 8*1024**2:
        raise ValueError("Maximum capture size is 8 MiB")
    return parse(path.read_bytes(),path.name)


@app.post("/api/analysis")
def analysis(options: Options):
    errors, library = [], {}
    if options.live:
        with lock:
            library.update((s["id"],s) for s in history)
    else:
        for path in files():
            try:
                info = path.stat()
                s = cached(path,info.st_mtime_ns,info.st_size)
                library.setdefault(s["id"],s)
            except (ValueError,OSError,csv.Error) as exc:
                errors.append(f"{path.name}: {exc}")
    sweeps = [analyze(s,options) for s in library.values()]
    changes(sweeps)
    index = next((i for i,s in enumerate(sweeps) if s["id"]==(options.selected or (state.get("latest") if options.live else None))),len(sweeps)-1 if options.live else 0)
    return dict(sweeps=sweeps,index=index,group=ensemble(sweeps,index,options.reference,options.alpha) if sweeps else None,
                errors=errors, hardware=state.copy())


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


def acquire(source):
    from tempfile import TemporaryDirectory
    from visualize_live import connect
    from contextlib import nullcontext
    with TemporaryDirectory() as folder:
        try:
            context = connect(source.host) if source.transport=="Ethernet" else nullcontext()
            with context as session:
                last = time.monotonic()
                archived = deque(maxlen=64)
                while not stop.is_set():
                    if session:
                        query,_ = session
                        start,end = [float(query(f"SENS:FREQ:{key}?")) for key in ("START","STOP")]
                        values = query("TRACE:DATA?").split(",")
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
                        state['latest'] = sweep['id']
                        if sweep["id"] not in {v["id"] for v in history}:
                            history.append(sweep)
                        if state["record"] and sweep["id"] not in archived:
                            ARCHIVE.mkdir(exist_ok=True)
                            with (ARCHIVE/name).open("xb") as output:
                                output.write(payload)
                            archived.append(sweep["id"])
                        now = time.monotonic()
                        state.update(mode="LIVE",rate=1/max(1e-6,now-last),revision=state["revision"]+1)
                        last = now
                    stop.wait(.2)
        except Exception as exc:
            with lock:
                state["error"] = str(exc)
        finally:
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
        state.update(mode="CONNECTING",error="",record=False)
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
                message = await asyncio.wait_for(ws.receive(), timeout=3)
                if message["type"] == "websocket.disconnect":
                    return
            except asyncio.TimeoutError:
                pass
    except (WebSocketDisconnect,RuntimeError,OSError):
        pass

