"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import {
  RadioTower,
  Menu,
  Maximize,
  FolderOpen,
  Plug,
  Play,
  Pause,
  RotateCcw,
  SkipBack,
  SkipForward,
  Circle,
  ZoomIn,
  ZoomOut,
  Scan,
  PanelsTopLeft,
  Download,
  SlidersHorizontal,
  X,
  Activity,
  ChevronRight,
} from "lucide-react";
import DingMenu from "./ding-menu";
import Plot from "./plot";
import { Data, fmt, initial, Panel, Sweep } from "./types";
const layouts = [
  "Vertical split",
  "Single",
  "Horizontal split",
  "Quad",
  "Large + two",
];
const useConsole = create<{ active: number; select: (i: number) => void }>(
  (set) => ({ active: 0, select: (active) => set({ active }) }),
);
const labels = [
  "Target level",
  "Target frequency",
  "Baseline",
  "Contrast",
  "Noise threshold",
  "Frequency offset",
  "Spectral spread",
  "RBW",
  "Sweep",
  "Time",
];
const defaults = {
  threshold: 12,
  k: 3,
  alpha: 0.3,
  direct_dbm: false,
  low_hz: 0,
  high_hz: 1e15,
  meter_min: 0,
  meter_max: 20,
};
async function post(path: string, body?: unknown) {
  const r = await fetch("/api/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw Error((await r.text()).slice(0, 350));
  return r.json();
}
export default function Console() {
  const [data, setData] = useState<Data | null>(null),
    [selected, pick] = useState(""),
    [reference, ref] = useState(""),
    [archiveFile, setArchiveFile] = useState(""),
    [savedRuns, setSavedRuns] = useState<{ filename: string; total: number }[]>([]),
    [settings, configure] = useState(defaults),
    [live, setLive] = useState(false),
    [playing, play] = useState(false),
    [speed, setSpeed] = useState(1),
    [menu, setMenu] = useState(""),
    [layout, setLayout] = useState(layouts[0]),
    [split, setSplit] = useState(50),
    [expanded, expand] = useState<number | null>(null),
    [panels, setPanels] = useState([
      initial("Polar spectrum"),
      initial("Waterfall"),
      initial("Spectrum analyzer"),
      initial("Power histogram"),
    ]),
    [error, report] = useState(""),
    [clock, setClock] = useState(""),
    [tick, refresh] = useState(0),
    [hidden, hide] = useState<string[]>([]),
    [compact, compactMode] = useState(false),
    [transport, source] = useState("Ethernet"),
    [host, setHost] = useState("192.168.113.206"),
    [native, setNative] = useState(false),
    [ready, setReady] = useState(false),
    [replayHz, setReplayHz] = useState<number | null>(null);
  const { active, select } = useConsole(),
    file = useRef<HTMLInputElement>(null),
    previous = useRef(0),
    requestState = useRef({ busy: false, pending: false, mounted: true }),
    requestAnalysis = useRef<() => void>(() => {}),
    optionsKey = useRef(""),
    liveRevision = useRef(0),
    liveSettingsKey = useRef("");
  useEffect(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem("fieldfox.console.v1") || "{}",
      );
      if (layouts.includes(saved.layout)) setLayout(saved.layout);
      if (saved.hidden) hide(saved.hidden);
      if (saved.settings) configure({ ...defaults, ...saved.settings, threshold: saved.contrastControl ? saved.settings.threshold : defaults.threshold });
      if (saved.panels?.length === 4) setPanels(saved.panels);
      if (saved.split) setSplit(saved.split);
      compactMode(!!saved.compact);
    } catch {}
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready)
      localStorage.setItem(
        "fieldfox.console.v1",
        JSON.stringify({ contrastControl: true, layout, hidden, settings, compact, panels, split }),
      );
  }, [ready, layout, hidden, settings, compact, panels, split]);
  useEffect(() => {
    optionsKey.current = JSON.stringify({ settings, reference, selected, live, archiveFile });
    requestAnalysis.current = () => {
      const state = requestState.current;
      if (state.busy) {
        state.pending = true;
        return;
      }
      state.busy = true;
      const key = optionsKey.current;
      fetch("/api/analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...settings, reference, selected, live }),
      })
        .then(async (r) => {
          if (!r.ok) throw Error(await r.text());
          return r.json();
        })
        .then((result) => {
          if (state.mounted && key === optionsKey.current) {
            setData(result);
            report("");
          }
        })
        .catch((e) => {
          if (state.mounted && key === optionsKey.current) report(String(e));
        })
        .finally(() => {
          state.busy = false;
          if (state.pending && state.mounted) {
            state.pending = false;
            requestAnalysis.current();
          }
        });
    };
  }, [selected, reference, settings, live, archiveFile]);
  useEffect(() => {
    if (!live && !archiveFile) requestAnalysis.current();
  }, [selected, reference, settings, tick, live, archiveFile]);
  useEffect(() => {
    if (menu !== "Source" && menu !== "Instrument menu") return;
    let active = true;
    fetch("/api/runs")
      .then((response) => response.json())
      .then((runs) => { if (active) setSavedRuns(runs); })
      .catch((e) => { if (active) report(String(e)); });
    return () => { active = false; };
  }, [menu]);
  const needsMatrix = panels.some(panel => panel.mode === "Measurement correlation");
  useEffect(() => {
    if (!live) return;
    const key = JSON.stringify({ settings, reference });
    if (liveSettingsKey.current && liveSettingsKey.current !== key) {
      liveRevision.current = 0;
      setData(null);
    }
    liveSettingsKey.current = key;
    let closed = false;
    const socket = new WebSocket("ws://" + location.hostname + ":8765/live");
    socket.onopen = () =>
      socket.send(
        JSON.stringify({
          options: { ...settings, reference, selected, live: true },
          after: liveRevision.current,
          latest: true,
          matrix: needsMatrix,
        }),
      );
    socket.onmessage = (event) => {
      if (closed) return;
      const packet = JSON.parse(event.data) as {
        revision: number;
        sweep: Sweep | null;
        group: Data["group"];
        hardware: Data["hardware"];
        reset?: boolean;
      };
      if (packet.sweep) {
        if (packet.revision <= liveRevision.current) return;
        liveRevision.current = packet.revision;
        setData((previous) => {
          const sweeps = [
            ...(packet.reset ? [] : previous?.sweeps || []),
            packet.sweep!,
          ].slice(-64);
          const selectedIndex = selected
            ? sweeps.findIndex((s) => s.id === selected)
            : -1;
          return {
            sweeps,
            index: selectedIndex >= 0 ? selectedIndex : sweeps.length - 1,
            group: packet.group,
            errors: [],
            hardware: packet.hardware,
          };
        });
      } else {
        setData((previous) => ({
          sweeps: previous?.sweeps || [],
          index: previous?.index || 0,
          group: packet.group,
          errors: previous?.errors || [],
          hardware: packet.hardware,
        }));
      }
    };
    socket.onclose = () => {
      if (!closed) report("Live stream disconnected");
    };
    return () => {
      closed = true;
      socket.close();
    };
  }, [live, settings, reference, selected, needsMatrix]);
  useEffect(() => {
    const state = requestState.current;
    state.mounted = true;
    return () => {
      state.mounted = false;
    };
  }, []);
  useEffect(() => {
    let socket: WebSocket | undefined,
      timer: ReturnType<typeof setInterval> | undefined;
    try {
      socket = new WebSocket("ws://" + location.hostname + ":8765/events");
      socket.onmessage = () => refresh((v) => v + 1);
      socket.onclose = () => {
        timer = setInterval(() => refresh((v) => v + 1), 3000);
      };
    } catch {
      timer = setInterval(() => refresh((v) => v + 1), 3000);
    }
    const t = setInterval(
      () => setClock(new Date().toLocaleTimeString("en-GB")),
      1000,
    );
    setClock(new Date().toLocaleTimeString("en-GB"));
    return () => {
      if (socket) {
        socket.onclose = null;
        socket.close();
      }
      clearInterval(t);
      clearInterval(timer);
    };
  }, []);
  const sweeps = data?.sweeps,
    s = sweeps?.[data?.index || 0],
    m = s?.metrics,
    hw = data?.hardware,
    totalCaptures = live ? hw?.total || 0 : data?.archive?.total || sweeps?.length || 0;
  const loadRun = useCallback(async (filename: string, position: number, pause = true) => {
    try {
      setArchiveFile(filename);
      setLive(false);
      pick("");
      if (pause) play(false);
      const result = await post("run-window", { ...settings, reference, filename, position });
      setData(result as Data);
      report("");
    } catch (e) {
      setArchiveFile("");
      report(String(e));
    }
  }, [settings, reference]);
  const step = useCallback(
    (d: number) => {
      if (data?.archive) {
        const { filename, total, first } = data.archive;
        const next = ((first + (data.index || 0) + d - 1 + total) % total) + 1;
        void loadRun(filename, next, false);
        return;
      }
      if (!sweeps?.length) return;
      pick(sweeps[((data?.index || 0) + d + sweeps.length) % sweeps.length].id);
    },
    [sweeps, data, loadRun],
  );
  useEffect(() => {
    if (!playing || live || !sweeps?.length) return;
    const t = setTimeout(() => step(1), 2000 / speed);
    return () => clearTimeout(t);
  }, [playing, live, speed, step, sweeps]);
  useEffect(() => {
    if (playing && s) {
      const t = performance.now();
      if (previous.current) setReplayHz(1000 / (t - previous.current));
      previous.current = t;
    } else {
      previous.current = 0;
      setReplayHz(null);
    }
  }, [playing, s?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = (i: number, patch: Partial<Panel>) =>
    setPanels((v) => v.map((p, j) => (i === j ? { ...p, ...patch } : p)));
  const action = async (fn: () => Promise<unknown>) => {
    try {
      report("");
      await fn();
      refresh((v) => v + 1);
    } catch (e) {
      report(String(e));
    }
  };
  const importing = async (f: File) => {
    await action(async () => {
      const r = await fetch("/api/import", {
        method: "POST",
        headers: { "x-name": encodeURIComponent(f.name) },
        body: f,
      });
      if (!r.ok) throw Error(await r.text());
      pick((await r.json()).id);
      play(false);
      setLive(false);
      setArchiveFile("");
    });
  };
  const rawCandidate = s?.qualifying ?? null;
  const confirmingLive = live && !selected && hw?.mode === "LIVE";
  const sampling = confirmingLive && hw?.calibration?.startsWith("Sampling");
  const status = live
      ? selected && hw?.mode === "LIVE"
        ? "PAUSED"
        : hw?.mode || "DISCONNECTED"
      : playing
        ? "REPLAY"
        : "PAUSED",
    caption = rawCandidate ? "Candidate" : "No candidate";
  const unit = s?.unit || "level",
    captureTime =
      String(s?.meta.trace_time || "").match(/\d\d:\d\d:\d\d/)?.[0] || "—";
  const values = [
    fmt(m?.peak),
    fmt(m?.peak_hz == null ? null : m.peak_hz / 1e6, 3),
    fmt(m?.baseline),
    fmt(m?.contrast),
    fmt(m?.detection_margin, 1),
    fmt(m?.offset_hz == null ? null : m.offset_hz / 1000, 1),
    fmt(m?.spread_hz == null ? null : m.spread_hz / 1000, 1),
    fmt(s?.meta.rbw == null ? null : Number(s.meta.rbw) / 1000, 0),
    s
      ? String(live ? s.run_index || totalCaptures : data?.archive ? data.archive.first + (data.index || 0) : (data?.index || 0) + 1).padStart(2, "0") +
        " / " +
        String(totalCaptures).padStart(2, "0")
      : "—",
    captureTime,
  ];
  const units = [
    unit,
    "MHz",
    unit,
    s?.unit === "dBm" ? "dB" : "level",
    "dB",
    "kHz",
    "kHz",
    "kHz",
    "IDX",
    "UTC",
  ];
  const count =
    layout === "Single"
      ? 1
      : layout === "Quad"
        ? 4
        : layout === "Large + two"
          ? 3
          : 2;
  const layoutChange = (v: string) => {
    setLayout(v);
    expand(null);
    select(0);
  };
  const download = () => {
    const url = URL.createObjectURL(
      new Blob(
        [JSON.stringify({ settings, reference, analysis: data }, null, 2)],
        { type: "application/json" },
      ),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "FieldFox-analysis.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const p = panels[active];
  const controls = (
    name: string,
    Icon: typeof Play,
    fn: () => void,
    disabled = false,
  ) => (
    <button title={name} aria-label={name} disabled={disabled} onClick={fn}>
      <Icon size={16} />
      <span>{name}</span>
    </button>
  );
  return (
    <main
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (f) void importing(f);
      }}
    >
      <div className="top flex items-center">
        <RadioTower size={17} color="#00d9ff" />
        <b>RECCO RF ANALYZER</b>
        <i />
        N9914B
        <i />
        <span className="source">{live ? transport : "CSV REPLAY"}</span>
        <div className="topmiddle">
          {panels[active].mode.toUpperCase()}　/　{s?.name || "NO CAPTURE"}
        </div>
        <span>{fmt(live ? hw?.rate : replayHz, 1)} Hz</span>
        <span className={hw?.record ? "rec" : ""}>
          ● REC {hw?.record ? "ON" : "OFF"}
        </span>
        <time>{clock}</time>
        <button
          title="Fullscreen"
          onClick={() =>
            void action(() =>
              document.fullscreenElement
                ? document.exitFullscreen()
                : document.documentElement.requestFullscreen(),
            )
          }
        >
          <Maximize size={14} />
        </button>
        <button
          className="blue"
          onClick={() => setMenu(menu ? "" : "Instrument menu")}
        >
          <Menu size={15} /> MENU
        </button>
      </div>
      <div className="workspace">
        <article>
          <div className="sectionhead">
            <Activity size={16} />
            <h1>Measurement workspace</h1>
            <span className="tag">{status}</span>
            <small>{totalCaptures} CAPTURES</small>
          </div>
          <div
            className={
              "plots layout" +
              layouts.indexOf(layout) +
              (expanded != null ? " expanded" : "")
            }
            style={{ "--split": split + "%" } as React.CSSProperties}
          >
            {Array.from({ length: count }, (_, i) =>
              (expanded == null || expanded === i) && s && data ? (
                <Plot
                  key={i}
                  n={i}
                  data={data}
                  s={s}
                  live={live && !selected}
                  active={active === i}
                  p={panels[i]}
                  threshold={m?.detection_margin ?? settings.threshold}
                  update={(v) => change(i, v)}
                  activate={() => select(i)}
                  expand={() => {
                    select(i);
                    expand(expanded === i ? null : i);
                  }}
                />
              ) : null,
            )}
            {!s && (
              <div className="empty">
                {" "}
                {error || hw?.error || "Waiting for a valid capture"}{" "}
              </div>
            )}
          </div>
          <div className="timeline">
            <span>SWEEP INDEX</span>
            <input
              aria-label="Playback timeline"
              type="range"
              min={0}
              max={Math.max(0, (data?.archive?.total || sweeps?.length || 1) - 1)}
              value={data?.archive ? data.archive.first - 1 + (data.index || 0) : data?.index || 0}
              onChange={(e) => {
                play(false);
                if (data?.archive) void loadRun(data.archive.filename, Number(e.target.value) + 1);
                else pick(sweeps![Number(e.target.value)].id);
              }}
            />
            <b>{values[8]}</b>
          </div>
        </article>
        <aside className={compact ? "compact" : ""}>
          <button className="railhead" onClick={() => setMenu("Readouts")}>
            <SlidersHorizontal size={16} /> Measurement readout{" "}
            <ChevronRight size={15} />
          </button>
          <div className="signal">
            <small title="Candidates only within 1800–1850 MHz; status follows each measured sweep">SIGNAL STATUS · 1800–1850 MHz</small>
            <strong className={rawCandidate ? "pass" : "quiet"}>
              ●　{caption}
            </strong>
          </div>
          <DingMenu green={confirmingLive && rawCandidate === true} />
          <label>Noise threshold {settings.threshold} dB <input aria-label="Noise threshold" type="range" min="0" max="100" step="0.5" value={settings.threshold} onChange={e => configure({ ...settings, threshold: Number(e.target.value) })} /></label>
          {confirmingLive && <button disabled={sampling} title="Remove the tag, keep the device in position, then sample 32 background sweeps" onClick={() => void action(() => post("calibrate"))}>{sampling ? hw?.calibration : "Calibrate without tag"}{hw?.calibration === "Calibrated" ? " ? Active" : ""}</button>}
          {labels.map(
            (v, i) =>
              !hidden.includes(v) && (
                <div className={"reading r" + i} key={v}>
                  <label>
                    {v.toUpperCase()}
                    <em>{units[i]}</em>
                  </label>
                  <strong>{values[i]}</strong>
                </div>
              ),
          )}
        </aside>
      </div>
      {error || hw?.error || data?.errors.length ? (
        <div className="warning" role="status">
          {error || hw?.error || data?.errors.join(" • ")}
        </div>
      ) : null}
      <nav>
        {controls("Source", FolderOpen, () => setMenu("Source"))}
        {controls("Connect", Plug, () => setMenu("Hardware"))}
        <i />
        {controls(
          "Play",
          Play,
          () => {
            if (live) {
              pick("");
              return;
            }
            play(true);
          },
          !s,
        )}
        {controls("Pause", Pause, () => {
          if (live) pick(s?.id || "");
          play(false);
        })}
        {controls(
          "Restart",
          RotateCcw,
          () => {
            if (data?.archive) {
              void loadRun(data.archive.filename, 1, false).then(() => play(true));
              return;
            }
            setLive(false);
            pick(sweeps?.[0]?.id || "");
            play(true);
          },
          !s,
        )}
        {controls(
          "Previous",
          SkipBack,
          () => {
            play(false);
            step(-1);
          },
          !s,
        )}
        {controls(
          "Next",
          SkipForward,
          () => {
            play(false);
            step(1);
          },
          !s,
        )}
        <select
          aria-label="Playback speed"
          value={speed}
          onChange={(e) => setSpeed(+e.target.value)}
        >
          {[0.5, 1, 2, 4].map((v) => (
            <option key={v} value={v}>
              {v}×
            </option>
          ))}
        </select>
        <i />
        {controls(
          hw?.record ? "Stop recording" : "Record",
          Circle,
          () => void action(() => post("record?enabled=" + !hw?.record)),
          hw?.mode !== "LIVE",
        )}
        {controls("Zoom out", ZoomOut, () =>
          change(active, { zoom: Math.max(1, p.zoom / 2) }),
        )}
        {controls("Zoom in", ZoomIn, () =>
          change(active, { zoom: Math.min(64, p.zoom * 2) }),
        )}
        {controls("Reset zoom", Scan, () =>
          change(active, { zoom: 1, rotation: 0.45 }),
        )}
        {controls("Layout", PanelsTopLeft, () => setMenu("Layout"))}
        {controls("Export", Download, download, !s)}
      </nav>
      <input
        hidden
        ref={file}
        type="file"
        accept=".csv"
        onChange={(e) => {
          if (e.target.files?.[0]) void importing(e.target.files[0]);
          e.target.value = "";
        }}
      />
      {menu && (
        <dialog open aria-label={menu}>
          <header>
            {menu}
            <button aria-label="Close menu" onClick={() => setMenu("")}>
              <X size={18} />
            </button>
          </header>
          <div
            className="tabs btn-group d-flex flex-wrap"
            role="group"
            aria-label="Instrument settings"
          >
            {[
              "Source",
              "Hardware",
              "Layout",
              "Display",
              "Analysis",
              "Readouts",
            ].map((v) => (
              <button
                className={menu === v ? "chosen" : ""}
                key={v}
                onClick={() => setMenu(v)}
              >
                {v}
              </button>
            ))}
          </div>
          {(menu === "Source" || menu === "Instrument menu") && (
            <>
              <label>
                Capture
                <select
                  aria-label="Capture" value={s?.id || ""}
                  onChange={(e) => {
                    if (data?.archive) {
                      const index = sweeps?.findIndex((sweep) => sweep.id === e.target.value) || 0;
                      void loadRun(data.archive.filename, data.archive.first + index);
                      return;
                    }
                    pick(e.target.value);
                    setLive(false);
                    play(false);
                  }}
                >
                  {sweeps?.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Saved run
                <select
                  aria-label="Saved run"
                  value={archiveFile}
                  onChange={(e) => { if (e.target.value) void loadRun(e.target.value, 1); }}
                >
                  <option value="">Choose a run</option>
                  {savedRuns.map((run) => (
                    <option value={run.filename} key={run.filename}>
                      {run.filename} ({run.total} saved)
                    </option>
                  ))}
                </select>
              </label>
              <button onClick={() => file.current?.click()}>Import CSV</button>
              <button
                onClick={() => {
                  setLive(false);
                  setArchiveFile("");
                  play(false);
                  pick("");
                  refresh((v) => v + 1);
                }}
              >
                Open replay library
              </button>
              <p>Drop a CSV onto the workspace to import it.</p>
            </>
          )}
          {menu === "Hardware" && (
            <>
              <label>
                Interface
                <select
                  value={transport}
                  onChange={(e) => source(e.target.value)}
                >
                  <option>USB</option>
                  <option>Ethernet</option>
                </select>
              </label>
              {transport === "USB" ? (
                <label>
                  <input
                    type="checkbox"
                    className="form-check-input"
                    checked={native}
                    onChange={(e) => setNative(e.target.checked)}
                  />{" "}
                  Native file export
                </label>
              ) : (
                <label>
                  FieldFox LAN address
                  <input
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                  />
                </label>
              )}
              <button
                onClick={() =>
                  void action(async () => {
                    await post("connect", { transport, host, native });
                    setArchiveFile("");
                    liveRevision.current = 0;
                    liveSettingsKey.current = "";
                    setData(null);
                    setLive(true);
                    pick("");
                    play(false);
                  })
                }
              >
                Start acquisition
              </button>
              <button onClick={() => void action(() => post("disconnect"))}>
                Disconnect
              </button>
              <p>
                {hw?.mode}　{hw?.error}
              </p>
            </>
          )}
          {menu === "Layout" && (
            <>
              <label>
                Workspace layout
                <select
                  value={layout}
                  onChange={(e) => layoutChange(e.target.value)}
                >
                  {layouts.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <label>
                Split position
                <input
                  type="range"
                  min={25}
                  max={75}
                  value={split}
                  onChange={(e) => setSplit(+e.target.value)}
                />
              </label>
            </>
          )}
          {menu === "Readouts" && (
            <>
              <label>
                <input
                  type="checkbox"
                  className="form-check-input"
                  checked={compact}
                  onChange={(e) => compactMode(e.target.checked)}
                />{" "}
                Compact readings
              </label>
              {labels.map((v) => (
                <label key={v}>
                  <input
                    type="checkbox"
                    className="form-check-input"
                    checked={!hidden.includes(v)}
                    onChange={() =>
                      hide(
                        hidden.includes(v)
                          ? hidden.filter((k) => k !== v)
                          : [...hidden, v],
                      )
                    }
                  />{" "}
                  {v}
                </label>
              ))}
            </>
          )}
          {menu === "Analysis" && (
            <>
              <label>
                <input
                  type="checkbox"
                  className="form-check-input"
                  checked={settings.direct_dbm}
                  onChange={(e) =>
                    configure({ ...settings, direct_dbm: e.target.checked })
                  }
                />{" "}
                Interpret direct traces as dBm
              </label>
              {(
                [
                  "k",
                  "alpha",
                  "low_hz",
                  "high_hz",
                  "meter_min",
                  "meter_max",
                ] as const
              ).map((k) => (
                <label key={k}>
                  {k.replaceAll("_", " ")}
                  <input
                    type="number"
                    step="any"
                    defaultValue={settings[k]}
                    onBlur={(e) => {
                      const v = e.target.valueAsNumber;
                      if (Number.isFinite(v))
                        configure({ ...settings, [k]: v });
                    }}
                  />
                </label>
              ))}
              <label>
                Comparison reference
                <select value={reference} onChange={(e) => ref(e.target.value)}>
                  <option value="">Select recording</option>
                  {sweeps?.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                Observed qualifying fraction　{fmt(data?.group?.persistence)}
                %　·　{data?.group?.valid} eligible recordings
              </p>
            </>
          )}
          {menu === "Display" && (
            <>
              <p>
                Channel {active + 1}　{p.mode}
              </p>
              {(
                [
                  "floor",
                  "ceiling",
                  "angle",
                  "history",
                  "scroll",
                  "rotation",
                ] as const
              ).map((k) => (
                <label key={k}>
                  {k}
                  <input
                    type="number"
                    step="any"
                    defaultValue={p[k]}
                    onBlur={(e) => {
                      const v = e.target.valueAsNumber;
                      if (
                        Number.isFinite(v) &&
                        (k !== "floor" || v < p.ceiling) &&
                        (k !== "ceiling" || v > p.floor) &&
                        (k !== "angle" || (v > 0 && v <= 360)) &&
                        (k !== "history" || (v >= 1 && v <= 64)) &&
                        (k !== "scroll" || v >= 0)
                      )
                        change(active, {
                          [k]: v,
                          ...(k === "floor" || k === "ceiling"
                            ? { autoScale: false }
                            : {}),
                        });
                    }}
                  />
                </label>
              ))}
              {(
                [
                  "autoScale",
                  "intensity",
                  "wire",
                  "inset",
                  "difference",
                  "linear",
                ] as const
              ).map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    className="form-check-input"
                    checked={p[k]}
                    onChange={(e) => change(active, { [k]: e.target.checked })}
                  />
                  {k}
                </label>
              ))}
              <label>
                History metric
                <select
                  value={p.historyKey}
                  onChange={(e) =>
                    change(active, { historyKey: e.target.value })
                  }
                >
                  {[
                    "contrast",
                    "peak",
                    "baseline",
                    "centroid_hz",
                    "peak_hz",
                  ].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              {sweeps?.map((v) => (
                <label key={v.id}>
                  <input
                    type="checkbox"
                    className="form-check-input"
                    checked={!p.hidden.includes(v.id)}
                    onChange={() =>
                      change(active, {
                        hidden: p.hidden.includes(v.id)
                          ? p.hidden.filter((k) => k !== v.id)
                          : [...p.hidden, v.id],
                      })
                    }
                  />
                  {v.name}
                </label>
              ))}
            </>
          )}
        </dialog>
      )}
    </main>
  );
}
