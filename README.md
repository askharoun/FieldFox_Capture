# FieldFox USB capture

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

