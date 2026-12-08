# FieldFox USB capture

## Replay dashboard

Run `python .\dashboard.py` in this folder, then open http://127.0.0.1:8765/.
The page replays the recorded CSV sweeps as a simulated live trace and checks this
folder for new `FieldFox_*.csv` captures every three seconds. Use Pause, Restart,
speed, and the candidate threshold controls to explore the data. A new capture
made with `capture_fieldfox.py` appears automatically.

The 1832 MHz indicator compares the strongest 1831.50–1832.75 MHz bin with the
median of nearby 1825–<1830 and >1835–1840 MHz bins. It is a candidate signal,
not proof of a tag: the existing captures have no tag/no-tag label, transmit
frequency, or distance. The direct CSV also has no embedded capture time or
instrument settings. The dashboard does not control the FieldFox.

Power on the N9914B, connect its Mini-USB device port to the PC with a USB data cable, and display the measurement you want. Open PowerShell in this folder and run one command.

```powershell
python .\capture_fieldfox.py
python .\capture_fieldfox.py --direct
```

Select Internal as the current storage location for the default export. The script uses a relative filename in that directory. The first command exports the selected formatted trace, copies the instrument CSV byte-for-byte into this folder, and removes the internal scratch file. Reserve the name temp_out.csv on the internal drive and run one capture at a time. Each output filename includes the local date and time.

The second command reads SA trace 1 or the selected NA/CAT trace directly. Use it for frequency-domain sweeps. The first column is frequency in Hz and the remaining columns are formatted trace values in the instrument's current units. For zero-span, time-domain, distance-domain, or other special displays, use the default export. Both commands read the current measurement. To capture a specific sweep, put the analyzer in Hold first.

## USB troubleshooting

- If no instrument appears, check Device Manager for a USB Test and Measurement device. Try a known data cable and another PC USB port. If Windows shows an unknown device, repair the NI-VISA USB/USBTMC driver and reconnect.
- To check enumeration from the same Python, run `python -c "import pyvisa; print(pyvisa.ResourceManager().list_resources())"`. NI MAX and streaming licenses are unnecessary.
- If PyVISA is missing in a different Python environment, run `python -m pip install pyvisa`. A native VISA library load error can indicate a Python/NI-VISA architecture mismatch.
- On timeout, close other instrument-control sessions, check the cable, and retry. If a transfer was interrupted, inspect the internal temp_out.csv before renaming or deleting it. Direct capture avoids internal storage.

