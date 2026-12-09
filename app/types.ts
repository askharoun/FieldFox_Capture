export const modes = [
  "Polar spectrum",
  "Waterfall",
  "Spectrum analyzer",
  "3D spectrum",
  "Focused spectrum",
  "Sweep comparison",
  "Signal history",
  "Power histogram",
  "Frequency persistence",
  "Maximum / minimum hold",
  "Background comparison",
  "Spectral statistics",
  "Polar waterfall",
  "Relative signal meter",
  "Measurement correlation",
] as const;
export type Mode = (typeof modes)[number];
export type Sweep = {
  id: string;
  name: string;
  run_index?: number | null;
  f: number[];
  p: number[];
  unit: string | null;
  meta: Record<string, string | number>;
  metrics: Record<string, number | null>;
  qualifying: boolean | null;
  z: number[] | null;
  hist: number[];
  edges: number[];
};
export type Group = {
  ids: string[];
  minimum: number[];
  maximum: number[];
  average: number[];
  ema: number[];
  matrix: { r: number | null; rmsd: number; normalized: number | null }[][];
  differences: number[] | null;
  linear: number[] | null;
  valid: number;
  persistence: number | null;
  counts: number[][];
  edges: number[];
};
export type Data = {
  sweeps: Sweep[];
  index: number;
  group: Group | null;
  errors: string[];
  archive?: { filename: string; total: number; first: number };
  hardware: {
    mode: string;
    error: string;
    rate: number | null;
    record: boolean;
    calibration?: string;
    total?: number;
    saved?: number;
    run_file?: string;
    revision?: number;
  };
};
export const fmt = (n: unknown, d = 2) =>
  typeof n === "number" && Number.isFinite(n)
    ? n !== 0 && Math.abs(n) < 0.5 * 10 ** -d
      ? n.toExponential(2)
      : n.toFixed(d)
    : "—";
export type Panel = {
  mode: Mode;
  zoom: number;
  autoScale: boolean;
  floor: number;
  ceiling: number;
  angle: number;
  intensity: boolean;
  history: number;
  scroll: number;
  wire: boolean;
  rotation: number;
  hidden: string[];
  historyKey: string;
  linear: boolean;
  difference: boolean;
  inset: boolean;
};
export const initial = (mode: Mode): Panel => ({
  mode,
  zoom: 1,
  autoScale: true,
  floor: -90,
  ceiling: -55,
  angle: 330,
  intensity: false,
  history: 64,
  scroll: 0,
  wire: false,
  rotation: 0.45,
  hidden: [],
  historyKey: "contrast",
  linear: false,
  difference: false,
  inset: false,
});
