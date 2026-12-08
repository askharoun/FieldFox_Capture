from contextlib import contextmanager
from pathlib import Path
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
    assert reply["group"]["valid"]==1 and reply["group"]["persistence"]==100
    assert (tmp_path/"FieldFox_copy.csv").read_bytes()==body
    assert client.post("/api/import",content=b"broken").status_code==422
    assert client.post("/api/analysis",json={"meter_min":30}).status_code==422


def test_disconnected_worker(monkeypatch):
    @contextmanager
    def offline(host):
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

