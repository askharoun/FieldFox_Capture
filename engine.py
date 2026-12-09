"""Numerical analysis of immutable FieldFox formatted traces."""
import csv
import hashlib
import io
from datetime import datetime
import numpy as np
from scipy.signal import find_peaks, peak_prominences

META = {"Num TracePoints": "declared_points", "ResolutionBW": "rbw", "VideoBW": "vbw",
        "RF Attenuation": "attenuation", "DATA UNIT": "unit", "FREQ UNIT": "frequency_unit",
        "TIMESTAMP": "timestamp", "TIMEZONE": "timezone", "MODEL": "model", "Detector": "detector",
        "Trace TIMESTAMP:": "trace_time", "CenterFreq": "declared_center", "SpanFreq": "declared_span"}


def parse(payload, name):
    rows = csv.reader(io.StringIO(payload.decode("utf-8-sig")), strict=True)
    meta, points = {}, []
    native = None
    begun = ended = False
    for line, row in enumerate(rows, 1):
        if not row or not any(item.strip() for item in row):
            continue
        first = row[0].strip()
        if native is None:
            native = first.startswith("!")
            if not native:
                if row != ["frequency_Hz", "trace_value"]:
                    raise ValueError("Expected frequency_Hz,trace_value")
                continue
        if native and first.startswith("!"):
            entry = ",".join(row).lstrip("! ").strip()
            for key, field in META.items():
                if entry.startswith(key + " "):
                    meta[field] = entry[len(key):].strip()
            continue
        if native and first == "BEGIN" and not begun and not points:
            begun = True
            continue
        if native and first == "END" and not ended:
            ended = True
            continue
        if ended or len(row) < 2 or (not native and len(row) != 2):
            raise ValueError(f"Malformed row {line}")
        points.append([float(row[0]), float(row[1])])
    if begun != ended or len(points) < 2:
        raise ValueError("Incomplete sweep")
    f, p = np.asarray(points).T
    if not np.isfinite(points).all() or not np.all(np.diff(f) > 0):
        raise ValueError("Expected finite levels and increasing frequencies")
    if meta.get("frequency_unit", "Hz").lower() != "hz":
        raise ValueError("Unsupported native frequency unit")
    if int(meta.get("declared_points", len(f))) != len(f):
        raise ValueError("Trace point count mismatch")
    for key in ("rbw", "vbw", "attenuation"):
        if key in meta:
            meta[key] = float(meta[key])
            if not np.isfinite(meta[key]):
                raise ValueError("Invalid " + key)
    return dict(id=hashlib.sha256(payload).hexdigest(), name=name, f=f, p=p, meta=meta, native=native)


def crossings(f, p, i):
    level = p[i] - 3
    bounds = []
    for step in (-1, 1):
        j = i
        while 0 <= j + step < len(p) and p[j + step] > level:
            j += step
        k = j + step
        if not 0 <= k < len(p):
            return None
        bounds.append(f[j] + (f[k]-f[j]) * (level-p[j])/(p[k]-p[j]))
    return bounds[1] - bounds[0]


def analyze(s, settings):
    f, p = s["f"], s["p"]
    unit = s["meta"].get("unit") or ("dBm" if settings.direct_dbm and not s["native"] else None)
    dbm = unit == "dBm"
    indices = np.flatnonzero((f >= 1800e6) & (f <= 1850e6))
    ref = p[indices]
    i = indices[np.argmax(p[indices])] if indices.size else None
    peak = p[i] if i is not None else None
    baseline = np.median(ref) if ref.size else None
    contrast = peak-baseline if peak is not None and baseline is not None else None
    noise_margin = settings.threshold
    qualifying = bool(contrast > 0 and contrast >= noise_margin) if dbm and contrast is not None and indices.size >= 5 else None
    if "calibration" in s and indices.size:
        floor, averaged = s["calibration"]
        rise = averaged[indices] - floor[indices]
        i = indices[np.argmax(rise)]
        peak, baseline = averaged[i], floor[i]
        contrast = peak - baseline
        qualifying = bool(contrast > 0 and contrast >= noise_margin) if dbm else None
    median = np.median(p)
    mad = np.median(abs(p-median))
    sigma = 1.4826 * mad
    q = np.percentile(p, [5,25,50,75,95])
    peaks = find_peaks(p)[0]
    j = np.argmin(abs(f-1832e6))
    hist, edges = np.histogram(p, bins=min(40,max(2,int(np.sqrt(len(p))))))
    m = dict(points=len(f), start_hz=f[0], stop_hz=f[-1], span_hz=np.ptp(f), center_hz=(f[0]+f[-1])/2,
             spacing_hz=np.median(np.diff(f)), uniform=bool(np.allclose(np.diff(f),np.median(np.diff(f)),rtol=1e-9)),
             peak=peak, peak_hz=f[i] if i is not None else None, baseline=baseline, contrast=contrast, detection_margin=noise_margin,
             offset_hz=f[i]-1832e6 if i is not None else None, reference_hz=f[j], reference_level=p[j],
             mean=p.mean(), median=median, std=p.std(), mad=mad, robust_sigma=sigma,
             peak_z=(peak-median)/sigma if sigma and peak is not None else None,
             adaptive_level=baseline+settings.k*1.4826*np.median(abs(ref-baseline)) if ref.size else None,
             prominence=peak_prominences(p,[i])[0][0] if i in peaks else None,
             bandwidth_hz=crossings(f,p,i) if dbm and i in peaks else None,
             iqr=q[3]-q[1], **dict(zip(("p05","p25","p50","p75","p95"),q)),
             relative_pct=100*np.clip((contrast-settings.meter_min)/(settings.meter_max-settings.meter_min),0,1)
             if dbm and contrast is not None else None)
    mask = (f >= settings.low_hz) & (f <= settings.high_hz)
    if mask.any():
        selected_q = np.percentile(p[mask], [5, 25, 50, 75, 95])
        m.update(dict(zip(("selected_p05","selected_p25","selected_p50","selected_p75","selected_p95"), selected_q)))
    if dbm and mask.any():
        levels, freq = p[mask], f[mask]
        weights = 10**((levels-levels.max())/10)
        weights /= weights.sum()
        centroid = np.dot(freq, weights)
        nonzero = weights[weights>0]
        m.update(centroid_hz=centroid, spread_hz=np.sqrt(np.dot(weights,(freq-centroid)**2)),
                 entropy=-np.dot(nonzero,np.log(nonzero))/np.log(len(weights)) if len(weights)>1 else None,
                 average_dbm=levels.max()+10*np.log10(np.mean(10**((levels-levels.max())/10))))
    if dbm and peak is not None:
        m.update(peak_mw=10**(peak/10),peak_w=10**((peak-30)/10))
    return dict(id=s["id"], name=s["name"], meta=s["meta"], unit=unit, f=f.tolist(), p=p.tolist(),
                metrics={key: (None if isinstance(v,float) and not np.isfinite(v) else v) for key,v in m.items()},
                z=((p-median)/sigma).tolist() if sigma else None, qualifying=qualifying, hist=hist.tolist(), edges=edges.tolist())


def ensemble(sweeps, index, reference, alpha, include_matrix=True):
    current = sweeps[index]
    compatible = [s for s in sweeps if s["f"] == current["f"] and s["unit"] == current["unit"] and (current['unit'] is not None or s['id']==current['id'])]
    rows = np.array([s["p"] for s in compatible])
    ema = rows[0].copy()
    for row in rows[1:]:
        ema = alpha*row + (1-alpha)*ema
    valid = [s["qualifying"] for s in compatible if s["qualifying"] is not None]
    matrix = []
    if include_matrix:
        with np.errstate(divide="ignore", invalid="ignore"):
            correlations = np.atleast_2d(np.corrcoef(rows))
        differences_by_pair = rows[:, None, :] - rows[None, :, :]
        rmsd = np.sqrt(np.mean(differences_by_pair**2, axis=2))
        row_max = rows.max(axis=1)
        row_min = rows.min(axis=1)
        spans = np.maximum(row_max[:, None], row_max[None, :]) - np.minimum(row_min[:, None], row_min[None, :])
        matrix = [[dict(r=float(correlations[i, j]) if np.isfinite(correlations[i, j]) else None,
                        rmsd=float(rmsd[i, j]), normalized=float(rmsd[i, j] / spans[i, j]) if spans[i, j] else None)
                   for j in range(len(rows))] for i in range(len(rows))]
    ref = next((s for s in compatible if s["id"]==reference),None)
    differences = np.array(current["p"])-np.array(ref["p"]) if ref else None
    linear = None
    if ref and current["unit"]=="dBm":
        linear = (10**(np.array(current["p"])/10)-10**(np.array(ref["p"])/10)).tolist()
    edges = np.histogram_bin_edges(rows, bins=32)
    buckets = np.clip(np.searchsorted(edges, rows, side="right")-1, 0, 31)
    counts = np.zeros((rows.shape[1], 32), dtype=np.int32)
    np.add.at(counts, (np.broadcast_to(np.arange(rows.shape[1]),rows.shape), buckets), 1)
    return dict(ids=[s["id"] for s in compatible], minimum=rows.min(axis=0).tolist(),
                maximum=rows.max(axis=0).tolist(), average=rows.mean(axis=0).tolist(), ema=ema.tolist(),
                matrix=matrix, differences=differences.tolist() if ref else None, linear=linear,
                valid=len(valid), persistence=100*sum(valid)/len(valid) if valid else None,
                counts=counts.tolist(), edges=edges.tolist())


def changes(sweeps):
    for i,s in enumerate(sweeps):
        prev = sweeps[i-1] if i else None
        a = s["metrics"]["peak_hz"]
        b = prev["metrics"]["peak_hz"] if prev else None
        delta = a-b if a is not None and b is not None else None
        rate = None
        if delta is not None:
            try:
                dates = [datetime.fromisoformat(x["meta"]["trace_time"]) for x in (prev,s)]
                seconds = (dates[1]-dates[0]).total_seconds()
                if seconds>0 and all(d.tzinfo for d in dates):
                    rate = delta/seconds
            except (KeyError, ValueError, TypeError):
                pass
        s["metrics"].update(peak_change_hz=delta, change_hz_per_s=rate)


