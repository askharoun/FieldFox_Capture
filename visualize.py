import csv
from pathlib import Path

import matplotlib.pyplot as plt


def plot_capture(path):
    frequencies = []
    powers = []
    with path.open(encoding="utf-8-sig", newline="") as capture:
        for row in csv.reader(capture):
            if len(row) < 2 or row[0].startswith("!"):
                continue
            try:
                frequency, power = map(float, row[:2])
            except ValueError:
                continue
            frequencies.append(frequency / 1e6)
            powers.append(power)

    if not powers:
        raise ValueError(f"No numeric trace data found in {path}")

    figure, axes = plt.subplots(figsize=(10, 5), constrained_layout=True)
    axes.plot(frequencies, powers, linewidth=1)
    axes.set(xlabel="Frequency (MHz)", ylabel="Power (dBm)",
             title=f"N9914B SA Scan — {path.name}")
    axes.margins(x=0.01, y=0.08)
    axes.grid(alpha=0.25)
    return figure


if __name__ == "__main__":
    directory = Path(__file__).resolve().parent
    newest = max(directory.glob("FieldFox_*.csv"), key=lambda p: p.name, default=None)
    if newest is None:
        raise SystemExit(f"No FieldFox capture files found in {directory}")
    plot_capture(newest)
    plt.show()
