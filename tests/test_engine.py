from pathlib import Path
import pytest
from engine import analyze, parse, ensemble
from service import Settings
from capture_fieldfox import block, direct
from unittest.mock import MagicMock

ROOT=Path(__file__).resolve().parents[1]
@pytest.mark.parametrize("path,expected",list(zip(sorted(ROOT.glob("FieldFox_20261202*.csv")),[
    (1831.50,-60.88849055,-69.58006535,8.69157480),
    (1832.00,-61.74484070,-71.29226005,9.54741935),
    (1832.00,-59.65592260,-70.98070584,11.32478324)])))
def test_original(path,expected):
    s=analyze(parse(path.read_bytes(),path.name),Settings())
    m=s["metrics"]
    assert [m["peak_hz"]/1e6,m["peak"],m["baseline"],m["contrast"]]==pytest.approx(expected,abs=1e-7,rel=0)
    assert m["spacing_hz"]==250000
    if "direct" in path.name:
        assert s["qualifying"] is None and "peak_mw" not in m


@pytest.mark.parametrize("body",["1,2","1,2\n1,3","1,nan\n2,3","1,2\nbad,3","1,2,3\n2,4,5"])
def test_invalid(body):
    with pytest.raises(ValueError):
        parse(("frequency_Hz,trace_value\n"+body).encode(),"bad.csv")


def test_missing_regions():
    s=analyze(parse(b"frequency_Hz,trace_value\n1,4\n3,4\n6,4","x"),Settings())
    assert s["metrics"]["peak"] is None and not s["metrics"]["uniform"]
    assert ensemble([s],0,s["id"],.5)["matrix"][0][0]["r"] is None


def test_usb_direct(tmp_path):
    dev=MagicMock()
    dev.query.side_effect=["1","2","2","ASC","0,No error"]
    dev.query_ascii_values.return_value=[-55,-56]
    path=tmp_path/"s.csv"
    direct(dev,"SA",path)
    assert parse(path.read_bytes(),path.name)["p"].tolist()==[-55,-56]
    assert block(b"#13abc\n")==b"abc"

