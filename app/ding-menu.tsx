import { useEffect, useRef, useState } from "react";

export default function DingMenu({ green }: { green: boolean }) {
  const context = useRef<AudioContext | null>(null);
  const clip = useRef<AudioBuffer | null>(null);
  const current = useRef<AudioScheduledSourceNode | null>(null);
  const previous = useRef(false);
  const lastAlert = useRef(-Infinity);
  const [enabled, enable] = useState(true);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  function unlock() {
    const audio = context.current ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume().catch(() => setError("Click Preview to enable browser audio."));
    return audio;
  }
  function ding() {
    const audio = context.current;
    if (!audio || audio.state !== "running") return;
    current.current?.stop();
    if (clip.current) {
      const source = audio.createBufferSource();
      source.buffer = clip.current;
      source.connect(audio.destination);
      source.start();
      current.current = source;
    } else {
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.frequency.value = 880;
      gain.gain.setValueAtTime(0.18, audio.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.32);
      tone.connect(gain).connect(audio.destination);
      tone.start();
      tone.stop(audio.currentTime + 0.33);
      current.current = tone;
    }
  }
  useEffect(() => {
    document.addEventListener("click", unlock);
    return () => {
      document.removeEventListener("click", unlock);
      void context.current?.close();
      context.current = null;
    };
  }, []);
  useEffect(() => {
    const now = performance.now();
    if (enabled && green && !previous.current && now - lastAlert.current >= 1000 && context.current?.state === "running") {
      ding();
      lastAlert.current = now;
    }
    previous.current = green;
  }, [green, enabled]);
  return <details><summary>Ding menu</summary>
    <label><input type="checkbox" checked={enabled} onChange={e => { enable(e.target.checked); if (!e.target.checked) current.current?.stop(); }} /> Sound on candidate</label>
    <label>Upload sound <input type="file" accept="audio/*" onChange={async e => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      try {
        const audio = unlock();
        const decoded = await audio.decodeAudioData(await file.arrayBuffer());
        clip.current = decoded;
        setName(file.name);
        setError("");
      } catch { setError("Could not play this file. Try a WAV or MP3."); }
    }} /></label>
    <span>{name || "Built-in ding"}</span>
    <button onClick={async () => { await unlock().resume(); ding(); }}>Preview</button>
    {name && <button onClick={() => { clip.current = null; setName(""); }}>Use built-in ding</button>}
    {error && <span role="status">{error}</span>}
  </details>;
}
