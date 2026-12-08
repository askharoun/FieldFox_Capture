"""Capture the current Keysight N9914B measurement over USBTMC."""
import argparse
from contextlib import closing
import csv
from datetime import datetime
import io
from pathlib import Path
import sys
import subprocess

import pyvisa

FOLDER = Path(__file__).resolve().parent
REMOTE = '"temp_out.csv"'


def connect(manager):
    resources = manager.list_resources("USB?*::INSTR")
    usb = [r for r in resources if r.upper().startswith("USB") and r.upper().endswith("::INSTR")]
    failures = []
    for address in sorted(usb, key=lambda r: not any(v in r.upper() for v in ("0X2A8D", "0X0957"))):
        device = None
        try:
            device = manager.open_resource(address)
            device.timeout = 3000
            identity = device.query("*IDN?").strip()
            fields = identity.upper().split(",")
            if len(fields) > 1 and fields[1].strip() == "N9914B":
                print(f"{address}\n{identity}")
                device.timeout = 30000
                return device
            failures.append(f"{address}: {identity}")
        except pyvisa.Error as exc:
            failures.append(f"{address}: {exc}")
        if device is not None:
            device.close()
    raise RuntimeError("N9914B not detected. Check the USB data cable and USBTMC driver. "
                       + ("; ".join(failures) or "No USB instrument resources found."))


def check(device):
    reply = device.query("SYST:ERR?").strip()
    if int(reply.split(",")[0]) != 0:
        raise RuntimeError(f"FieldFox reported {reply}")


def completed(device):
    if device.query("*OPC?").strip() not in ("1", "+1"):
        raise RuntimeError("FieldFox did not confirm completion.")
    check(device)


def block(raw):
    if len(raw) < 3 or raw[:1] != b"#" or raw[1:2] not in b"123456789":
        raise ValueError("Expected an IEEE 488.2 definite-length file block.")
    start = 2 + int(raw[1:2])
    length = raw[2:start]
    if len(length) != start - 2 or not length.isdigit():
        raise ValueError("Invalid block length.")
    end = start + int(length)
    if end == start or end > len(raw) or raw[end:] not in (b"", b"\n", b"\r\n"):
        raise ValueError("Empty, truncated, or malformed file transfer.")
    return raw[start:end]


def flash(device, path):
    current = device.query("MMEM:CDIR?").strip().strip('"').upper()
    if not current.startswith("[INTERNAL]:"):
        raise RuntimeError("Select Internal storage on the FieldFox or run with --direct.")
    listing = device.query("MMEM:CAT?")
    check(device)
    if "temp_out.csv" in listing.lower():
        raise RuntimeError("Internal temp_out.csv already exists. Use --direct or rename it first.")
    device.write(f"MMEM:STOR:FDATA {REMOTE}")
    completed(device)
    try:
        device.write(f"MMEM:DATA? {REMOTE}")
        payload = block(device.read_raw())
        with path.open("xb") as output:
            output.write(payload)
        print(f"Saved {path}")
    finally:
        device.write(f"MMEM:DEL {REMOTE}")
        completed(device)


def direct(device, mode, path):
    if mode not in ("SA", "NA", "CAT"):
        raise ValueError(f"Direct capture does not support {mode}. Use the default export.")
    start = float(device.query("SENS:FREQ:START?"))
    stop = float(device.query("SENS:FREQ:STOP?"))
    count = int(device.query("SENS:SWE:POIN?"))
    if count < 1 or (mode == "SA" and start == stop):
        raise ValueError("Direct capture requires a frequency sweep. Use the default export.")
    original = device.query("FORM:DATA?").strip()
    change = not original.upper().startswith("ASC")
    try:
        if change:
            device.write("FORM:DATA ASC,0")
        command = "TRACE:DATA?" if mode == "SA" else "CALC:DATA:FDATA?"
        values = device.query_ascii_values(command)
        if mode == "SA":
            axis = [start + (stop - start) * n / max(1, count - 1) for n in range(count)]
        else:
            axis = device.query_ascii_values("SENS:FREQ:DATA?")
        check(device)
    finally:
        if change:
            device.write(f"FORM:DATA {original}")
            check(device)
    widths = (1,) if mode == "SA" else (1, 2)
    width = len(values) // count
    if len(axis) != count or width not in widths or len(values) != count * width:
        raise ValueError(f"Inconsistent sweep: {count} points, {len(axis)} frequencies, {len(values)} values.")
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerow(["frequency_Hz", "trace_value"] if width == 1 else
                    ["frequency_Hz", "trace_value_1", "trace_value_2"])
    for idx, freq in enumerate(axis):
        writer.writerow([freq, *values[idx * width:(idx + 1) * width]])
    with path.open("x", encoding="utf-8", newline="") as output:
        output.write(buffer.getvalue())
    print(f"Saved {count} points to {path}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--direct", action="store_true", help="read trace values without using flash")
    parser.add_argument("--output-dir", type=Path, default=FOLDER)
    args = parser.parse_args()
    try:
        with closing(pyvisa.ResourceManager()) as manager, connect(manager) as device:
            mode = device.query("INST:SEL?").strip().strip('"').upper()
            print(f"Active mode: {mode}")
            name = datetime.now().strftime("FieldFox_%Y%m%d_%H%M%S_%f")
            path = args.output_dir / (name + ("_direct.csv" if args.direct else ".csv"))
            if args.direct:
                direct(device, mode, path)
            else:
                flash(device, path)
    except (pyvisa.Error, OSError, ValueError, RuntimeError) as exc:
        print(f"Capture error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    # Native VISA discovery/open can stall before a session I/O timeout applies.
    if sys.argv[1:2] == ["--visa-worker"]:
        del sys.argv[1]
        sys.exit(main())
    try:
        worker = [sys.executable, "-u", str(Path(__file__).resolve()), "--visa-worker", *sys.argv[1:]]
        sys.exit(subprocess.run(worker, timeout=120).returncode)
    except subprocess.TimeoutExpired:
        sys.exit("NI-VISA stopped responding for 120 seconds. Reconnect Mini-USB, then retry. "
                 "If exporting via flash, check the internal temp_out.csv.")






