"""Live FieldFox spectrum plot and controls over Ethernet."""
import argparse
from contextlib import contextmanager
import math
import socket
import struct
import time

import matplotlib.pyplot as plt
from matplotlib.animation import FuncAnimation
from matplotlib.widgets import Button, CheckButtons, TextBox


@contextmanager
def connect(host, binary=False):
    with socket.create_connection((host, 5025), timeout=5) as sock:
        sock.settimeout(5)
        with sock.makefile("rb") as reader:
            def write(command):
                sock.sendall((command + "\n").encode("ascii"))

            def query(command):
                write(command)
                if binary and command.strip().upper() == "TRACE:DATA?":
                    prefix = reader.read(2)
                    if len(prefix) != 2 or prefix[:1] != b"#" or prefix[1:2] not in b"123456789":
                        raise ValueError("Invalid FieldFox binary block header")
                    digits = prefix[1] - ord("0")
                    count_bytes = reader.read(digits)
                    if len(count_bytes) != digits or not count_bytes.isdigit():
                        raise ValueError("Invalid FieldFox binary block length")
                    length = int(count_bytes)
                    if length < 8 or length > 8 * 1024**2 or length % 4:
                        raise ValueError("Invalid FieldFox trace length")
                    block = reader.read(length)
                    if len(block) != length:
                        raise ConnectionError("FieldFox disconnected during a binary trace")
                    terminator = reader.read(1)
                    if terminator == b"\r":
                        terminator = reader.read(1)
                    if terminator != b"\n":
                        raise ValueError("FieldFox binary trace is missing its terminator")
                    return struct.unpack(f"<{length // 4}f", block)
                reply = reader.readline()
                if not reply.endswith(b"\n"):
                    raise ConnectionError("FieldFox disconnected during a query.")
                return reply.decode("ascii").strip()

            identity = query("*IDN?")
            if "N9914B" not in identity.upper():
                raise ValueError(f"Expected an N9914B. Received {identity}")
            if query("INST:SEL?").strip('"').upper() != "SA":
                raise ValueError("Select Spectrum Analyzer (SA) mode on the FieldFox.")
            original = query("FORM:DATA?")
            target = "REAL,32" if binary else "ASC,0"
            changed = not original.upper().startswith("REAL,32" if binary else "ASC")
            try:
                if changed:
                    write(f"FORM:DATA {target}")
                yield query, write
            finally:
                if changed:
                    write(f"FORM:DATA {original}")


def show_live(query, write):
    fig, ax = plt.subplots(figsize=(11, 8))
    fig.subplots_adjust(bottom=0.39, left=0.10, right=0.97, top=0.93)
    line, = ax.plot([], [], linewidth=1)
    ax.set(xlabel="Frequency (MHz)", ylabel="Power (dBm)", title="N9914B live SA trace")
    ax.grid(alpha=0.25)
    status = fig.text(0.10, 0.015, "Target 24 updates/s", fontsize=9)
    settings = [
        ("Center MHz", "SENS:FREQ:CENT", 1e6, False),
        ("Span MHz", "SENS:FREQ:SPAN", 1e6, False),
        ("RBW kHz", "SENS:BAND:RES", 1e3, True),
        ("VBW kHz", "SENS:BAND:VID", 1e3, True),
        ("Ref dBm", "DISP:WIND:TRAC:Y:RLEV", 1, False),
        ("Atten dB", "SENS:POW:ATT", 1, True),
    ]
    boxes = []
    axis_range = None
    axis_checked = 0
    frames = 0
    rate_checked = time.monotonic()
    y_range = None
    latest_frequencies = []
    latest_values = []
    markers = []
    label_max = False
    max_dot, = ax.plot([], [], "o", color="crimson", markersize=6, visible=False)
    max_label = ax.annotate("", (0, 0), xytext=(8, 12), textcoords="offset points",
                            color="crimson", fontsize=9, visible=False)

    def update_markers():
        if not latest_values:
            return
        for frequency, dot, annotation, number in markers:
            index = min(range(len(latest_frequencies)),
                        key=lambda i: abs(latest_frequencies[i] - frequency))
            x, y = latest_frequencies[index], latest_values[index]
            dot.set_data([x], [y])
            annotation.xy = (x, y)
            annotation.set_text(f"M{number}  {x:.3f} MHz, {y:.1f} dBm")
        if label_max:
            finite = [i for i, value in enumerate(latest_values) if math.isfinite(value)]
            if finite:
                index = max(finite, key=lambda i: latest_values[i])
                x, y = latest_frequencies[index], latest_values[index]
                max_dot.set_data([x], [y])
                max_label.xy = (x, y)
                max_label.set_text(f"Max  {x:.3f} MHz, {y:.1f} dBm")
                max_dot.set_visible(True)
                max_label.set_visible(True)
                return
        max_dot.set_visible(False)
        max_label.set_visible(False)

    def add_marker(event):
        if event.inaxes != ax or event.button != 1 or event.xdata is None or not latest_values:
            return
        if len(markers) == 6:
            _, old_dot, old_label, _ = markers.pop(0)
            old_dot.remove()
            old_label.remove()
        used = {marker[3] for marker in markers}
        number = next(number for number in range(1, 7) if number not in used)
        dot, = ax.plot([], [], "o", color="darkorange", markersize=5)
        annotation = ax.annotate("", (0, 0), xytext=(8, -17), textcoords="offset points",
                                 color="darkorange", fontsize=9)
        markers.append((event.xdata, dot, annotation, number))
        update_markers()
        fig.canvas.draw_idle()

    def clear_markers(_):
        for _, dot, annotation, _ in markers:
            dot.remove()
            annotation.remove()
        markers.clear()
        fig.canvas.draw_idle()

    def toggle_max(_):
        nonlocal label_max
        label_max = not label_max
        update_markers()
        fig.canvas.draw_idle()

    fig.canvas.mpl_connect("button_press_event", add_marker)
    max_check = CheckButtons(fig.add_axes((0.10, 0.07, 0.18, 0.055)), ["Label Max"], [False])
    max_check.on_clicked(toggle_max)
    clear_button = Button(fig.add_axes((0.35, 0.075, 0.16, 0.043)), "Clear Markers")
    clear_button.on_clicked(clear_markers)
    fig.text(0.10, 0.045, "Click plot to place up to 6 markers", fontsize=9)

    def set_y_range(text):
        nonlocal y_range
        try:
            if text.strip().lower() == "auto":
                y_range = None
                ax.autoscale(enable=True, axis="y")
                ax.relim()
                ax.autoscale_view()
            else:
                limits = [float(part.strip()) for part in text.split(",")]
                if len(limits) != 2 or not all(math.isfinite(limit) for limit in limits):
                    raise ValueError("Enter two dBm limits separated by a comma")
                if limits[0] >= limits[1]:
                    raise ValueError("The lower limit must be below the upper limit")
                y_range = tuple(limits)
                ax.set_ylim(*y_range)
            status.set_text(f"Y range: {text.strip()}")
        except ValueError as exc:
            status.set_text(f"Y range error: {exc}")
        fig.canvas.draw_idle()

    y_box = TextBox(fig.add_axes((0.74, 0.075, 0.20, 0.043)),
                    "Y range dBm", initial="auto")
    y_box.on_submit(set_y_range)

    def read_setting(command, scale, auto):
        if auto and query(f"{command}:AUTO?") in ("1", "+1"):
            return "auto"
        return f"{float(query(command + '?')) / scale:g}"

    def apply(text, command, scale, auto, box):
        nonlocal axis_checked
        try:
            value = text.strip().lower()
            if auto and value == "auto":
                write(f"{command}:AUTO ON")
            else:
                number = float(value)
                if not -1e12 < number < 1e12 or (command != "DISP:WIND:TRAC:Y:RLEV" and number < 0):
                    raise ValueError("Enter a valid number")
                if auto:
                    write(f"{command}:AUTO OFF")
                write(f"{command} {number * scale:g}")
            error = query("SYST:ERR?")
            if int(error.split(",", 1)[0]) != 0:
                raise ValueError(error)
            actual = read_setting(command, scale, auto)
            if box.text != actual:
                box.set_val(actual)
            axis_checked = 0
            status.set_text(f"Applied {box.label.get_text()}: {actual}")
        except (OSError, ValueError) as exc:
            status.set_text(f"Setting failed: {exc}")
        fig.canvas.draw_idle()

    for index, (label, command, scale, auto) in enumerate(settings):
        column, row = divmod(index, 3)
        x = 0.18 + column * 0.47
        y = 0.305 - row * 0.07
        widget_ax = fig.add_axes((x, y, 0.28, 0.042))
        box = TextBox(widget_ax, label, initial=read_setting(command, scale, auto))
        box.on_submit(lambda value, c=command, s=scale, a=auto, b=box: apply(value, c, s, a, b))
        boxes.append(box)

    def refresh(_):
        nonlocal axis_range, axis_checked, frames, rate_checked
        nonlocal latest_frequencies, latest_values
        try:
            now = time.monotonic()
            if axis_range is None or now - axis_checked >= 1:
                start = float(query("SENS:FREQ:START?")) / 1e6
                stop = float(query("SENS:FREQ:STOP?")) / 1e6
                if start >= stop:
                    raise ValueError("Select a nonzero frequency span")
                axis_range = start, stop
                axis_checked = now
            values = [float(value) for value in query("TRACE:DATA?").split(",")]
            if len(values) < 2:
                raise ValueError("Trace has fewer than two points")
            start, stop = axis_range
            step = (stop - start) / (len(values) - 1)
            latest_frequencies = [start + i * step for i in range(len(values))]
            latest_values = values
            line.set_data(latest_frequencies, values)
            ax.relim()
            ax.autoscale_view(scaley=y_range is None)
            update_markers()
            frames += 1
            if now - rate_checked >= 1:
                status.set_text(f"{frames / (now - rate_checked):.1f} updates/s (target 24)")
                frames = 0
                rate_checked = now
        except (OSError, ValueError) as exc:
            animation.event_source.stop()
            status.set_text(f"Live update stopped: {exc}")
        return (line,)

    animation = FuncAnimation(fig, refresh, init_func=lambda: (), interval=1000 / 24,
                              cache_frame_data=False)
    plt.show()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("host", help="FieldFox Ethernet IP address or hostname")
    args = parser.parse_args()
    try:
        with connect(args.host) as (query, write):
            show_live(query, write)
    except (OSError, ValueError) as error:
        parser.exit(1, f"FieldFox connection error: {error}\n")
