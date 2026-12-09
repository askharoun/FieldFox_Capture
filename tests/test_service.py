from contextlib import contextmanager
from collections import deque
from pathlib import Path
import io
import sqlite3
import struct
import time
from unittest.mock import patch
import numpy as np
import pytest
from fastapi.testclient import TestClient
import service
from engine import parse, analyze, ensemble, changes
from service import Settings
from visualize_live import connect

client=TestClient(service.app)
body=b"frequency_Hz,trace_value\n1825000000,-80\n1832000000,-60\n1836000000,-80"


def test_import_and_discovery(tmp_path,monkeypatch):
    monkeypatch.setattr(service,"DATA",tmp_path)
    monkeypatch.setattr(service,"ARCHIVE",tmp_path/"recordings")
    for _ in range(2):
        assert client.post("/api/import",content=body).status_code==200
    (tmp_path/"FieldFox_copy.csv").write_bytes(body)
    (tmp_path/"FieldFox_bad.csv").write_bytes(body+b"\nbroken")
    reply=client.post("/api/analysis",json={"direct_dbm":True}).json()
    assert len(reply["sweeps"])==1 and reply["errors"]
    assert reply["group"]["valid"]==0 and reply["group"]["persistence"] is None
    assert (tmp_path/"FieldFox_copy.csv").read_bytes()==body
    assert client.post("/api/import",content=b"broken").status_code==422
    assert client.post("/api/analysis",json={"meter_min":30}).status_code==422


def test_disconnected_worker(monkeypatch):
    @contextmanager
    def offline(host, binary=False):
        raise ConnectionError("Isolated instrument is offline")
        yield
    monkeypatch.setattr("visualize_live.connect",offline)
    service.start(service.Source(transport="Ethernet",host="127.0.0.1"))
    service.worker.join(5)
    assert service.state["mode"]=="DISCONNECTED" and "offline" in service.state["error"]
    assert client.post("/api/record?enabled=true").status_code==409


def test_native_boundaries():
    for data in [b"! FILETYPE CSV\nBEGIN\n1,2\n2,3",b"! Num TracePoints 3\nBEGIN\n1,2\n2,3\nEND"]:
        with pytest.raises(ValueError): parse(data,"invalid.csv")


def test_weights_and_comparison():
    model=Settings(direct_dbm=True)
    s=analyze(parse(body,"first.csv"),model)
    t=analyze(parse(body.replace(b"-60",b"-63"),"second.csv"),model)
    m=s["metrics"]
    assert m["peak_mw"]==pytest.approx(1e-6)
    assert m["peak_w"]==pytest.approx(1e-9)
    assert m["average_dbm"]==pytest.approx(10*np.log10(1.02e-6/3))
    assert m["peak_z"] is None
    assert m["bandwidth_hz"]==pytest.approx(1.65e6)
    group=ensemble([s,t],1,s["id"],.25)
    assert group["differences"]==[0,-3,0]
    assert group["linear"][1]<0 and group["ema"][1]==-60.75
    assert group["matrix"][0][1]["r"]==pytest.approx(1)
    changes([s,t])
    assert t["metrics"]["peak_change_hz"]==0 and t["metrics"]["change_hz_per_s"] is None


def test_live_stream_delivers_each_sweep_in_order(monkeypatch):
    first = parse(body, "first.csv")
    second = parse(body.replace(b"-60", b"-63"), "second.csv")
    first["revision"] = 1
    second["revision"] = 2
    first["run_index"] = 1
    second["run_index"] = 2
    monkeypatch.setattr(service, "history", deque([first, second], maxlen=64))
    monkeypatch.setattr(service, "state", dict(mode="LIVE", record=False, error="", rate=6, revision=2))
    with client.websocket_connect("/live", headers={"origin":"http://127.0.0.1:3000"}) as ws:
        ws.send_json({"options":{"live":True,"direct_dbm":True},"after":0})
        frames = [ws.receive_json(), ws.receive_json()]
    assert [frame["revision"] for frame in frames] == [1, 2]
    assert [frame["sweep"]["name"] for frame in frames] == ["first.csv", "second.csv"]
    assert [len(frame["group"]["ids"]) for frame in frames] == [1, 2]


def test_one_archive_file_contains_entire_run(tmp_path, monkeypatch):
    monkeypatch.setattr(service, "ARCHIVE", tmp_path)
    @contextmanager
    def changing_trace(_host, binary=False):
        sequence = 0
        def query(command):
            nonlocal sequence
            if command == "SENS:FREQ:START?": return "1"
            if command == "SENS:FREQ:STOP?": return "2"
            sequence += 1
            return f"{sequence},{sequence+1}"
        yield query, lambda _command: None
    monkeypatch.setattr("visualize_live.connect", changing_trace)
    service.start(service.Source(transport="Ethernet", host="127.0.0.1"))
    deadline = time.monotonic() + 3
    while service.state["mode"] != "LIVE" and time.monotonic() < deadline:
        time.sleep(.02)
    service.record(True)
    deadline = time.monotonic() + 3
    while service.state["saved"] < 5 and time.monotonic() < deadline:
        time.sleep(.02)
    service.disconnect()
    service.worker.join(5)
    runs = list(tmp_path.glob("Run_*.sqlite3"))
    assert len(runs) == 1
    with sqlite3.connect(runs[0]) as database:
        saved = database.execute("SELECT COUNT(*) FROM sweeps").fetchone()[0]
    assert saved >= 5 and saved == service.state["saved"]
    assert len(list(service.read_run(runs[0]))) == saved


def test_saved_run_can_seek_past_64_to_high_thousands(tmp_path, monkeypatch):
    monkeypatch.setattr(service, "ARCHIVE", tmp_path)
    path = tmp_path / "Run_large.sqlite3"
    with sqlite3.connect(path) as database:
        database.execute("CREATE TABLE sweeps (revision INTEGER PRIMARY KEY, run_index INTEGER NOT NULL, name TEXT NOT NULL, payload BLOB NOT NULL)")
        database.executemany(
            "INSERT INTO sweeps (revision, run_index, name, payload) VALUES (?, ?, ?, ?)",
            ((i, i, f"FieldFox_{i}.csv", body) for i in range(1, 10001)),
        )
    result = service.run_window(service.RunWindow(filename=path.name, position=9876, direct_dbm=True))
    assert result["archive"]["total"] == 10000
    assert len(result["sweeps"]) == 64
    assert result["sweeps"][result["index"]]["run_index"] == 9876


def test_binary_trace_restores_original_transfer_format(monkeypatch):
    class Socket:
        def __init__(self):
            block = struct.pack("<2f", -61.25, -62.5)
            self.reader = io.BytesIO(
                b"Keysight Technologies,N9914B,serial,firmware\n"
                b'"SA"\nASC,0\n#18' + block + b"\n"
            )
            self.sent = []
        def __enter__(self): return self
        def __exit__(self, *_): return None
        def settimeout(self, _timeout): pass
        def makefile(self, _mode): return self.reader
        def sendall(self, payload): self.sent.append(payload)
    instrument = Socket()
    monkeypatch.setattr("visualize_live.socket.create_connection", lambda *_args, **_kwargs: instrument)
    with connect("127.0.0.1", binary=True) as (query, _write):
        assert query("TRACE:DATA?") == pytest.approx((-61.25, -62.5))
    assert b"FORM:DATA REAL,32\n" in instrument.sent
    assert instrument.sent[-1] == b"FORM:DATA ASC,0\n"

