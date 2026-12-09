"use client";
import { memo, useMemo, useEffect, useRef, useState } from "react";
import { Crosshair, Minus, Plus, Maximize2 } from "lucide-react";
import { Data, fmt, modes, Mode, Panel, Sweep } from "./types";
const colors = [
  "#000000",
  "#091448",
  "#005dff",
  "#00d9ff",
  "#00ff36",
  "#ffea00",
  "#ff8c00",
  "#ff2020",
];
function heat(v: number) {
  const t = Math.min(1, Math.max(0, v)) * 7,
    i = Math.min(6, Math.floor(t));
  const rgb = [1, 3, 5].map((k) => {
    const a = parseInt(colors[i].slice(k, k + 2), 16),
      b = parseInt(colors[i + 1].slice(k, k + 2), 16);
    return Math.round(a + (b - a) * (t - i));
  });
  return "rgb(" + rgb.join(",") + ")";
}
const heatPalette = Array.from({ length: 256 }, (_, i) => heat(i / 255));
const fastHeat = (v: number) =>
  heatPalette[Math.max(0, Math.min(255, Math.round(v * 255)))];
const ink = ["#00d9ff", "#ffea00", "#eb54ff", "#ff8c00"];
type Hit = {
  x: number;
  y: number;
  label: string;
  frequency?: number;
  level?: number;
};
type Props = {
  n: number;
  data: Data;
  s: Sweep;
  live: boolean;
  p: Panel;
  active: boolean;
  update: (x: Partial<Panel>) => void;
  activate: () => void;
  expand: () => void;
  threshold: number;
};
export default memo(function Plot({
  n,
  data,
  s,
  live,
  p: settings,
  active,
  update,
  activate,
  expand,
  threshold,
}: Props) {
  const p = useMemo(
    () =>
      settings.autoScale && data.group
        ? {
            ...settings,
            floor: data.group.edges[0],
            ceiling: data.group.edges.at(-1)!,
          }
        : settings,
    [settings, data.group],
  );
  const canvas = useRef<HTMLCanvasElement>(null),
    hits = useRef<Hit[]>([]),
    visualLevels = useRef<number[]>([]),
    visualAxis = useRef(""),
    visualTime = useRef(0),
    fpsWindow = useRef({ start: 0, frames: 0 }),
    waterfallArea = useRef<{
      rows: Sweep[];
      numbers: number[];
      frequencies: number[];
      left: number;
      right: number;
      top: number;
      height: number;
      low: number;
      span: number;
    } | null>(null),
    drag = useRef<number | null>(null);
  const gridCache = useRef<{ key: string; image: HTMLCanvasElement } | null>(
    null,
  );
  const [delta, setDelta] = useState("");
  const [cursor, setCursor] = useState(""),
    [marker, setMarker] = useState<Hit | null>(null),
    [renderFps, setRenderFps] = useState(0);
  useEffect(() => {
    setMarker(null);
    setCursor("");
    setDelta("");
  }, [s.id, p.mode]);
  useEffect(() => {
    const el = canvas.current,
      g = el?.getContext("2d"),
      group = data.group;
    if (!el || !g || !group) return;
    const draw = () => {
      const w = el.clientWidth,
        h = el.clientHeight;
      if (w < 20 || h < 20) return;
      const now = performance.now(),
        axis = [s.f.length, s.f[0], s.f.at(-1)].join("/");
      if (!live || visualAxis.current !== axis || visualLevels.current.length !== s.p.length) {
        visualLevels.current = s.p.slice();
        visualAxis.current = axis;
      } else {
        const elapsed = Math.min(100, Math.max(0, now - visualTime.current)),
          blend = 1 - Math.exp(-elapsed / 50);
        for (let i = 0; i < s.p.length; i++)
          visualLevels.current[i] += (s.p[i] - visualLevels.current[i]) * blend;
      }
      visualTime.current = now;
      const liveLevels = visualLevels.current;
      const d = devicePixelRatio;
      const pixelWidth = Math.round(w * d),
        pixelHeight = Math.round(h * d);
      if (el.width !== pixelWidth) el.width = pixelWidth;
      if (el.height !== pixelHeight) el.height = pixelHeight;
      g.setTransform(d, 0, 0, d, 0, 0);
      g.fillStyle = "#000";
      g.fillRect(0, 0, w, h);
      const L = 52,
        R = w - 22,
        T = 30,
        B = h - 40,
        cx = w / 2,
        cy = h / 2,
        rad = Math.max(15, Math.min(w - 85, h - 68) / 2),
        tau = 2 * Math.PI;
      const label = (
        str: string,
        x: number,
        y: number,
        color = "#a7adb1",
        align: CanvasTextAlign = "left",
        size = 11,
      ) => {
        g.fillStyle = color;
        g.font = size + "px 'IBM Plex Mono', monospace";
        g.textAlign = align;
        g.fillText(str, x, y);
      };
      const line = (
        x: number,
        y: number,
        a: number,
        b: number,
        c: string,
        width = 1,
      ) => {
        g.strokeStyle = c;
        g.lineWidth = width;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(a, b);
        g.stroke();
      };
      const arc = (
        x: number,
        y: number,
        r: number,
        a: number,
        b: number,
        c: string,
        width = 1,
      ) => {
        g.beginPath();
        g.strokeStyle = c;
        g.lineWidth = width;
        g.arc(x, y, Math.max(0.1, r), a, b);
        g.stroke();
      };
      const full = s.f.at(-1)! - s.f[0],
        focus = p.mode === "Focused spectrum",
        span = (focus ? Math.min(full, 15e6) : full) / p.zoom,
        mid = focus ? 1832e6 : (s.f[0] + s.f.at(-1)!) / 2;
      const lo = mid - span / 2,
        hi = mid + span / 2,
        x = (f: number) => L + ((f - lo) / span) * (R - L),
        norm = (v: number) => (v - p.floor) / (p.ceiling - p.floor),
        y = (v: number) => B - Math.max(0, Math.min(1, norm(v))) * (B - T);
      const all = data.sweeps.filter(
          (v) => group.ids.includes(v.id) && !p.hidden.includes(v.id),
        ),
        end = Math.max(0, all.length - p.scroll),
        rows = all.slice(Math.max(0, end - p.history), end);
      const freq = Float64Array.from(s.f),
        unit = s.unit || "level",
        hit: Hit[] = [];
      waterfallArea.current = null;
      const info = (i: number, row = s) =>
        fmt(row.f[i] / 1e6, 3) +
        " MHz  ·  " +
        fmt(row.p[i]) +
        " " +
        (row.unit || "level") +
        (row.metrics.baseline != null
          ? "  ·  Δ " + fmt(row.p[i] - row.metrics.baseline)
          : "");
      const points = (arr: number[], color: string, yy = y, xx = x) => {
        g.strokeStyle = color;
        g.lineWidth = 1.4;
        g.beginPath();
        let first = true;
        arr.forEach((v, i) => {
          if (freq[i] < lo || freq[i] > hi) return;
          const a = xx(freq[i]),
            b = yy(v);
          if (first) {
            g.moveTo(a, b);
            first = false;
          } else g.lineTo(a, b);
        });
        g.stroke();
      };
      const grid = (
        ymin = p.floor,
        ymax = p.ceiling,
        xmin = lo / 1e6,
        xmax = hi / 1e6,
        xname = "FREQUENCY / MHz",
        yname = unit,
      ) => {
        for (let i = 0; i <= 4; i++) {
          const u = i / 4,
            a = L + u * (R - L),
            b = B - u * (B - T);
          line(a, T, a, B, "#123b24");
          line(L, b, R, b, "#123b24");
          label(
            fmt(xmin + u * (xmax - xmin), 1),
            a,
            B + 16,
            undefined,
            "center",
          );
          label(
            fmt(ymin + u * (ymax - ymin), 1),
            L - 5,
            b + 4,
            undefined,
            "right",
          );
        }
        label(xname, (L + R) / 2, h - 4, "#a7adb1", "center");
        label(yname, L, T - 10);
      };
      if (p.mode === "Polar spectrum" || p.mode === "Polar waterfall") {
        const a0 = Math.PI / 2 + ((360 - p.angle) * Math.PI) / 360,
          as = (p.angle * Math.PI) / 180,
          ang = (f: number) => a0 + ((f - lo) / span) * as;
        const polar = (v: number, a: number) => [
          cx + v * Math.cos(a),
          cy + v * Math.sin(a),
        ];
        const gridKey = [w, h, d, lo, hi, p.angle].join("/");
        if (gridCache.current?.key === gridKey) {
          g.drawImage(gridCache.current.image, 0, 0, w, h);
        } else {
          for (let i = 0; i < 120; i++) {
            const a = (i * tau) / 120,
              long = i % 10 === 0;
            const [ax, ay] = polar(rad + 2, a),
              [bx, by] = polar(rad + (long ? 11 : 5), a);
            line(ax, ay, bx, by, long ? "#00ff36" : "#005c19");
          }
          for (let i = 1; i <= 5; i++)
            arc(cx, cy, (rad * i) / 5, 0, tau, "#005c19");
          for (let i = 0; i < 12; i++) {
            const [a, b] = polar(rad, (i * tau) / 12);
            line(cx, cy, a, b, "#123b24");
          }
          for (let i = 0; i <= 8; i++) {
            const a = a0 + (i * as) / 8,
              [ax, ay] = polar(rad + 19, a);
            label(
              fmt((lo + (i * span) / 8) / 1e6, 1),
              ax,
              ay + 3,
              "#00ff36",
              "center",
              10,
            );
          }
          const image = document.createElement("canvas");
          image.width = el.width;
          image.height = el.height;
          image.getContext("2d")?.drawImage(el, 0, 0);
          gridCache.current = { key: gridKey, image };
        }
        if (p.mode === "Polar waterfall")
          rows.forEach((row, j) => {
            const width = (rad * 0.79) / rows.length;
            row.p.forEach((v, i) => {
              if (freq[i] < lo || freq[i] > hi) return;
              arc(
                cx,
                cy,
                rad * 0.2 + (j + 0.5) * width,
                ang(freq[i]),
                ang(Math.min(hi, freq[i + 1] ?? hi)) + 0.001,
                fastHeat(norm(v)),
                width + 0.5,
              );
            });
          });
        else {
          const drawTrace = (row: Sweep, fade: number) => {
            let last: number[] | null = null;
            const levels = row === s ? liveLevels : row.p;
            if (fade < 1) {
              const paths = Array.from({ length: 16 }, () => new Path2D()),
                used = new Array<boolean>(16).fill(false);
              levels.forEach((v, i) => {
                if (freq[i] < lo || freq[i] > hi) return;
                const a = ang(freq[i]),
                  r = rad * (0.2 + 0.8 * Math.max(0, Math.min(1, norm(v)))),
                  pt = polar(r, a),
                  from = p.intensity ? polar(rad * 0.2, a) : last;
                if (from) {
                  const bucket = Math.max(0, Math.min(15, Math.round(norm(v) * 15)));
                  paths[bucket].moveTo(from[0], from[1]);
                  paths[bucket].lineTo(pt[0], pt[1]);
                  used[bucket] = true;
                }
                last = pt;
              });
              g.globalAlpha = fade;
              g.lineWidth = p.intensity ? 2 : 1.7;
              paths.forEach((path, i) => {
                if (used[i]) {
                  g.strokeStyle = fastHeat(i / 15);
                  g.stroke(path);
                }
              });
              g.globalAlpha = 1;
              return;
            }
            g.globalAlpha = fade;
            levels.forEach((v, i) => {
              if (freq[i] < lo || freq[i] > hi) return;
              const a = ang(freq[i]),
                r = rad * (0.2 + 0.8 * Math.max(0, Math.min(1, norm(v)))),
                pt = polar(r, a);
              if (p.intensity) {
                const base = polar(rad * 0.2, a);
                line(
                  ...(base as [number, number]),
                  ...(pt as [number, number]),
                  fastHeat(norm(v)),
                  2,
                );
              } else if (last)
                line(last[0], last[1], pt[0], pt[1], fastHeat(norm(v)), 1.7);
              if (row === s)
                hit.push({
                  x: pt[0],
                  y: pt[1],
                  label: info(i),
                  frequency: freq[i],
                  level: s.p[i],
                });
              last = pt;
            });
            g.globalAlpha = 1;
          };
          rows.filter((v) => v !== s).forEach((v) => drawTrace(v, 0.16));
          drawTrace(s, 1);
          for (let i = 0; i < 5; i++)
            label(
              fmt(p.floor + (i * (p.ceiling - p.floor)) / 4, 0),
              cx + 4,
              cy + rad * (0.2 + i * 0.2),
              "#80ad85",
            );
          line(cx - 6, cy, cx + 6, cy, "#00ff36");
          line(cx, cy - 6, cx, cy + 6, "#00ff36");
        }
        if (p.inset) {
          g.fillStyle = "#050505";
          g.fillRect(12, 10, 128, 55);
          label("CANDIDATE / MHz", 16, 23, "#00d9ff");
          let prev: number[] | null = null;
          s.f.forEach((f, i) => {
            if (f < 1831.5e6 || f > 1832.75e6) return;
            const pt = [
              16 + (120 * (f - 1831.5e6)) / 1.25e6,
              60 - 30 * norm(s.p[i]),
            ];
            if (prev) line(prev[0], prev[1], pt[0], pt[1], ink[0]);
            prev = pt;
          });
        }
      } else if (p.mode === "Waterfall" || p.mode === "Frequency persistence") {
        const waterfall = p.mode === "Waterfall";
        const mapHeight = Math.min(
          (B - T) * 0.64,
          Math.max(36, rows.length * 34),
        );
        if (waterfall) {
          waterfallArea.current = {
            rows,
            numbers: rows.map((row) => data.sweeps.indexOf(row) + 1),
            frequencies: s.f,
            left: L,
            right: R,
            top: T,
            height: mapHeight,
            low: lo,
            span,
          };
          label("RECORDED SWEEPS", L, T - 10);
          rows.forEach((row, j) =>
            label(
              String(data.sweeps.indexOf(row) + 1).padStart(2, "0"),
              L - 8,
              T + ((j + 0.5) * mapHeight) / rows.length + 4,
              "#a7adb1",
              "right",
            ),
          );
        } else
          grid(
            p.floor,
            p.ceiling,
            lo / 1e6,
            hi / 1e6,
            "FREQUENCY / MHz",
            "AMPLITUDE / " + unit,
          );
        freq.forEach((f, i) => {
          const left = Math.max(L, x((f + (freq[i - 1] ?? f)) / 2)),
            right = Math.min(R, x((f + (freq[i + 1] ?? f)) / 2));
          if (right < left) return;
          if (waterfall)
            rows.forEach((row, j) => {
              const height = mapHeight / rows.length;
              g.fillStyle = fastHeat(norm(row.p[i]));
              g.fillRect(left, T + j * height, right - left + 0.3, height);
            });
          else
            group.counts[i].forEach((count, j) => {
              if (!count) return;
              const a = y(group.edges[j + 1]),
                b = y(group.edges[j]);
              g.fillStyle = heat(count / group.ids.length);
              g.fillRect(left, a, right - left + 0.4, Math.max(1, b - a));
            });
        });
        if (waterfall) {
          const top = T + mapHeight + 52,
            yy = (v: number) =>
              B - Math.max(0, Math.min(1, norm(v))) * (B - top);
          label("SELECTED SWEEP   /   " + unit, L, top - 12, "#00d9ff");
          for (let j = 0; j <= 4; j++) {
            const t = j / 4,
              a = L + t * (R - L),
              b = B - t * (B - top);
            line(L, b, R, b, "#123b24");
            line(a, top, a, B, "#123b24");
            label(
              fmt(p.floor + t * (p.ceiling - p.floor), 1),
              L - 6,
              b + 3,
              undefined,
              "right",
            );
            label(
              fmt((lo + t * span) / 1e6, 1),
              a,
              B + 17,
              undefined,
              "center",
            );
          }
          points(liveLevels, ink[0], yy);
          label("FREQUENCY / MHz", (L + R) / 2, h - 4, undefined, "center");
          s.f.forEach((f, i) => {
            if (f >= lo && f <= hi)
              hit.push({
                x: x(f),
                y: yy(liveLevels[i]),
                frequency: f,
                level: s.p[i],
                label: info(i),
              });
          });
        }
      } else if (p.mode === "3D spectrum") {
        const ct = Math.cos(p.rotation),
          st = Math.sin(p.rotation);
        label("FREQUENCY × SWEEP INDEX × " + unit.toUpperCase(), L, T);
        rows.forEach((row, j) => {
          let prev: number[] | null = null;
          row.p.forEach((v, i) => {
            if (freq[i] < lo || freq[i] > hi) return;
            const u = (freq[i] - lo) / span - 0.5,
              t = (j / Math.max(1, rows.length - 1) - 0.5) * 0.45;
            const a = cx + (u * ct - t * st) * (R - L) * 0.85,
              b =
                cy +
                (u * st + t * ct) * (B - T) * 0.36 -
                (norm(v) - 0.5) * (B - T) * 0.65;
            if (prev)
              line(
                prev[0],
                prev[1],
                a,
                b,
                p.wire ? ink[0] : heat(norm(v)),
                p.wire ? 1 : 2,
              );
            if (
              p.wire &&
              j > 0 &&
              i % Math.max(1, Math.floor(freq.length / 50)) === 0
            ) {
              const oldT =
                ((j - 1) / Math.max(1, rows.length - 1) - 0.5) * 0.45;
              line(
                a,
                b,
                cx + (u * ct - oldT * st) * (R - L) * 0.85,
                cy +
                  (u * st + oldT * ct) * (B - T) * 0.36 -
                  (norm(rows[j - 1].p[i]) - 0.5) * (B - T) * 0.65,
                "#005c19",
              );
            }
            prev = [a, b];
          });
        });
      } else if (p.mode === "Power histogram") {
        const max = Math.max(...s.hist);
        grid(
          0,
          max,
          s.edges[0],
          s.edges.at(-1)!,
          "LEVEL / " + unit,
          "BIN COUNT",
        );
        s.hist.forEach((v, i) => {
          const bw = (R - L) / s.hist.length;
          g.fillStyle = ink[0];
          g.fillRect(
            L + i * bw,
            B - (v / max) * (B - T),
            Math.max(1, bw - 1),
            (v / max) * (B - T),
          );
        });
        label(
          "MEAN " +
            fmt(s.metrics.mean) +
            "   MED " +
            fmt(s.metrics.median) +
            "   σ " +
            fmt(s.metrics.std),
          L,
          T + 16,
          "white",
        );
        label(
          "P05 " +
            fmt(s.metrics.p05) +
            "   P25 " +
            fmt(s.metrics.p25) +
            "   P75 " +
            fmt(s.metrics.p75) +
            "   P95 " +
            fmt(s.metrics.p95),
          L,
          T + 32,
          "white",
        );
      } else if (p.mode === "Signal history") {
        const vals = rows.map((v) => v.metrics[p.historyKey] ?? null),
          good = vals.filter((v) => v !== null);
        const floor = Math.min(...good),
          ceil = Math.max(...good);
        if (good.length) {
          const first = data.sweeps.indexOf(rows[0]) + 1,
            last = data.sweeps.indexOf(rows.at(-1)!) + 1;
          grid(floor, ceil, first, last, "SWEEP INDEX", p.historyKey);
          let prev: number[] | null = null;
          vals.forEach((v, j) => {
            if (v == null) {
              prev = null;
              return;
            }
            const a =
                L +
                ((data.sweeps.indexOf(rows[j]) + 1 - first) /
                  Math.max(1, last - first)) *
                  (R - L),
              b = B - ((v - floor) / (ceil - floor || 1)) * (B - T);
            if (prev) line(prev[0], prev[1], a, b, ink[0]);
            g.fillStyle = ink[0];
            g.fillRect(a - 2, b - 2, 4, 4);
            prev = [a, b];
          });
        } else label("No valid observations", L, T);
      } else if (p.mode === "Relative signal meter") {
        const val = s.metrics.relative_pct;
        label("NORMALIZED CONTRAST", L, cy - 40);
        for (let i = 0; i < 40; i++) {
          g.fillStyle =
            val != null && i * 2.5 < val ? heat(0.45 + i / 75) : "#101315";
          g.fillRect(L + (i * (R - L)) / 40, cy, (R - L) / 40 - 2, 30);
        }
        label(fmt(val, 1) + " %", L, cy + 62);
      } else if (p.mode === "Measurement correlation") {
        const cell = Math.min(
          (R - L) / group.ids.length,
          (B - T) / group.ids.length,
        );
        group.ids.forEach((id, i) => {
          const idx = String(data.sweeps.findIndex((v) => v.id === id) + 1);
          if (cell >= 14) {
            label(idx, L + (i + 0.5) * cell, T - 5, undefined, "center");
            label(idx, L - 5, T + (i + 0.5) * cell, undefined, "right");
          }
        });
        group.matrix.forEach((row, j) =>
          row.forEach((v, i) => {
            const a = L + i * cell,
              b = T + j * cell;
            g.fillStyle = v.r == null ? "#343434" : heat((v.r + 1) / 2);
            g.globalAlpha = 0.45;
            g.fillRect(a, b, cell - 1, cell - 1);
            g.globalAlpha = 1;
            if (cell > 54) {
              label(fmt(v.r, 3), a + cell / 2, b + cell / 2, "white", "center");
              label(
                "nΔ " + fmt(v.normalized, 2),
                a + cell / 2,
                b + cell / 2 + 16,
                "white",
                "center",
              );
            }
          }),
        );
        label("PEARSON r  /  NORMALIZED RMSD", L, B + 22);
      } else if (p.mode !== "Spectral statistics") {
        if (
          p.mode === "Background comparison" ||
          (p.mode === "Sweep comparison" && p.difference)
        ) {
          const diff = p.linear ? group.linear : group.differences;
          if (diff) {
            const limit =
              diff.reduce((a, b) => Math.max(a, Math.abs(b)), 0) || 1;
            grid(
              -limit,
              limit,
              lo / 1e6,
              hi / 1e6,
              "FREQUENCY / MHz",
              p.linear
                ? "SIGNED POWER DIFFERENCE / mW"
                : s.unit === "dBm"
                  ? "LOG RATIO / dB"
                  : "LEVEL DIFFERENCE",
            );
            points(
              diff,
              ink[2],
              (v) => (B + T) / 2 - ((v / limit) * (B - T)) / 2,
            );
          } else label("Select a compatible reference in MENU", L, cy);
        } else {
          grid();
          if (p.mode === "Maximum / minimum hold") {
            [group.maximum, group.minimum, group.average, group.ema].forEach(
              (v, i) => points(v, ink[i]),
            );
            label("MAX / MIN / MEAN / EMA", L, B - 9);
          } else if (p.mode === "Sweep comparison") {
            rows.forEach((v, i) => {
              points(v === s ? liveLevels : v.p, ink[i % 4]);
              if (i < 8)
                label(
                  "S" + (data.sweeps.indexOf(v) + 1),
                  L + i * 30,
                  T + 14,
                  ink[i % 4],
                );
            });
          } else {
            for (const [a, b] of [
              [1825, 1830],
              [1835, 1840],
              [1831.5, 1832.75],
            ]) {
              const l = Math.max(L, x(a * 1e6)),
                r = Math.min(R, x(b * 1e6));
              if (r > l) {
                g.fillStyle = a === 1831.5 ? "#281e07" : "#082211";
                g.fillRect(l, T, r - l, B - T);
              }
            }
            points(liveLevels, "#ffea00");
            if (s.metrics.baseline != null && s.unit === "dBm")
              line(
                L,
                y(s.metrics.baseline + threshold),
                R,
                y(s.metrics.baseline + threshold),
                "#ff8c00",
              );
            if (s.metrics.peak_hz != null && s.metrics.peak != null) {
              const a = x(s.metrics.peak_hz);
              if (a >= L && a <= R)
                arc(a, y(s.metrics.peak), 5, 0, tau, ink[1]);
            }
            freq.forEach((f, i) => {
              if (f >= lo && f <= hi)
                hit.push({
                  x: x(f),
                  y: y(liveLevels[i]),
                  label: info(i),
                  frequency: freq[i],
                  level: s.p[i],
                });
            });
          }
        }
      }
      hits.current = hit;
      if (marker) {
        line(marker.x, T, marker.x, B, "#00d9ff");
        arc(marker.x, marker.y, 4, 0, tau, "white");
      }
    };
    let id = 0,
      lastFrame = 0;
    const frame = (now: number) => {
      if (now - lastFrame >= 1000 / 40) {
        draw();
        lastFrame = now;
        const window = fpsWindow.current;
        if (!window.start) window.start = now;
        window.frames++;
        if (now - window.start >= 1000) {
          setRenderFps(Math.round((window.frames * 1000) / (now - window.start)));
          window.frames = 0;
          window.start = now;
        }
      }
      id = requestAnimationFrame(frame);
    };
    id = requestAnimationFrame(live ? frame : draw);
    const observer = new ResizeObserver(draw);
    observer.observe(el);
    return () => {
      cancelAnimationFrame(id);
      observer.disconnect();
    };
  }, [p, s, data, threshold, marker, live]);
  const inspect = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect(),
      x = e.clientX - rect.left,
      y = e.clientY - rect.top;
    const area = waterfallArea.current;
    if (
      area &&
      area.rows.length > 0 &&
      x >= area.left &&
      x <= area.right &&
      y >= area.top &&
      y < area.top + area.height
    ) {
      const rowIndex = Math.min(
          area.rows.length - 1,
          Math.floor(((y - area.top) / area.height) * area.rows.length),
        ),
        target = area.low + ((x - area.left) / (area.right - area.left)) * area.span,
        frequencies = area.frequencies;
      let first = 0,
        last = frequencies.length - 1;
      while (first < last) {
        const middle = Math.floor((first + last) / 2);
        if (frequencies[middle] < target) first = middle + 1;
        else last = middle;
      }
      const index =
          first > 0 &&
          Math.abs(frequencies[first - 1] - target) <
            Math.abs(frequencies[first] - target)
            ? first - 1
            : first,
        row = area.rows[rowIndex],
        frequency = row.f[index],
        level = row.p[index];
      return {
        x,
        y,
        frequency,
        level,
        label:
          "Sweep " +
          area.numbers[rowIndex] +
          " · " +
          fmt(frequency / 1e6, 3) +
          " MHz · " +
          fmt(level) +
          " " +
          (row.unit || "level") +
          (row.metrics.baseline != null
            ? " · Δ " + fmt(level - row.metrics.baseline)
            : ""),
      };
    }
    return hits.current.reduce<Hit | null>(
      (best, v) =>
        !best ||
        Math.hypot(v.x - x, v.y - y) < Math.hypot(best.x - x, best.y - y)
          ? v
          : best,
      null,
    );
  };
  return (
    <section
      onClick={activate}
      className={"plot " + (active ? "active" : "")}
      onDoubleClick={expand}
    >
      <header>
        <span className="index">CH {String(n + 1).padStart(2, "0")}</span>
        <select
          aria-label={"Display " + (n + 1)}
          value={p.mode}
          onChange={(e) => update({ mode: e.target.value as Mode })}
        >
          {modes.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <button
          aria-label="Expand display"
          onClick={(e) => {
            e.stopPropagation();
            expand();
          }}
        >
          <Maximize2 size={15} />
        </button>
      </header>
      <div className="plotmeta">
        <span>
          {p.mode.startsWith("Polar")
            ? "ANGULAR SPAN  " + p.angle + "°"
            : "SOURCE  " + (s.meta.model || "CSV TRACE")}
        </span>
        <span>{live ? `${renderFps || "—"} FPS · ` : ""}{s.f.length} PTS</span>
      </div>
      {p.mode === "Spectral statistics" ? (
        <dl className="stats">
          {Object.entries(s.metrics).map(([k, v]) => (
            <div key={k}>
              <dt>{k.replaceAll("_", " ")}</dt>
              <dd>{typeof v === "boolean" ? String(v) : fmt(v, 4)}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <canvas
          aria-label={p.mode}
          ref={canvas}
          onPointerDown={(e) => {
            drag.current = e.clientX;
            const hit = inspect(e);
            if (hit) {
              if (
                marker?.frequency != null &&
                hit.frequency != null &&
                marker.level != null &&
                hit.level != null
              )
                setDelta(
                  "Δ " +
                    fmt((hit.frequency - marker.frequency) / 1e3, 1) +
                    " kHz / " +
                    fmt(hit.level - marker.level) +
                    " " +
                    (s.unit === "dBm" ? "dB" : "level"),
                );
              setCursor(hit.label);
              setMarker(hit);
            }
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerMove={(e) => {
            if (p.mode === "3D spectrum" && drag.current != null && e.buttons) {
              update({
                rotation: p.rotation + (e.clientX - drag.current) / 120,
              });
              drag.current = e.clientX;
            } else {
              const hit = inspect(e);
              if (hit) setCursor(hit.label);
            }
          }}
        />
      )}
      <div className="plotread">
        <Crosshair size={14} />
        <span>
          {delta ? delta + "　" : ""}
          {cursor ||
            marker?.label ||
            "TARGET  " +
              fmt(
                s.metrics.reference_hz != null
                  ? s.metrics.reference_hz / 1e6
                  : null,
                2,
              ) +
              " MHz   /   " +
              fmt(s.metrics.reference_level) +
              " " +
              (s.unit || "level")}
        </span>
      </div>
      <footer>
        <span>
          {p.mode === "Waterfall"
            ? "POWER SCALE"
            : p.mode === "Polar spectrum"
              ? "RADIAL LEVEL"
              : "DISPLAY SCALE"}
        </span>
        {p.mode === "Waterfall" && <i className="scale" />}
        <small>
          {fmt(p.floor,1)} … {fmt(p.ceiling,1)} {s.unit || "level"}
        </small>
        <button
          aria-label="Decrease panel zoom"
          onClick={() => update({ zoom: Math.max(1, p.zoom / 2) })}
        >
          <Minus size={13} />
        </button>
        <button
          aria-label="Reset panel zoom"
          onClick={() => update({ zoom: 1, rotation: 0.45 })}
        >
          {p.zoom}×
        </button>
        <button
          aria-label="Increase panel zoom"
          onClick={() => update({ zoom: Math.min(64, p.zoom * 2) })}
        >
          <Plus size={13} />
        </button>
      </footer>
    </section>
  );
});
