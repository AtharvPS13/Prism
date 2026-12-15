import { useEffect, useMemo, useRef, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from "recharts";
import type { Recording } from "./monitorTypes";
import { loadSample, openRecording, frameAt, loadCapture, incidentEvents } from "./replay";
import type { Replay } from "./replay";
import { MONITOR_URL } from "./useMonitor";
import { TCPInternalsPanel } from "./TcpDetails";

const speeds = [0.1, 0.25, 0.5, 1, 2, 5, 10];

function clock(seconds: number) {
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

function ReplayPlayer({ replay }: { replay: Replay }) {
  const { frames } = replay;
  const duration = frames[frames.length - 1].elapsed;
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [expandedFlow, setExpandedFlow] = useState<string>();
  const frame = frameAt(frames, time);
  const finished = time >= duration;
  const events = useMemo(() => incidentEvents(frames), [frames]);
  const chart = useMemo(() => {
    const stride = Math.max(1, Math.ceil(frames.length / 600));
    const points: Replay["frames"] = [];
    let peakRtt: number | null = null;
    let lowestFairness: number | null = null;
    let topShare: number | null = null;
    const markers = new Map<string, number>();
    for (let index = 0; index < frames.length; index++) {
      const point = frames[index];
      if (point.rtt !== null) peakRtt = Math.max(peakRtt ?? point.rtt, point.rtt);
      if (point.fairness !== null) lowestFairness = Math.min(lowestFairness ?? point.fairness, point.fairness);
      if (point.share !== null) topShare = Math.max(topShare ?? point.share, point.share);
      if (point.marker && !markers.has(point.marker)) markers.set(point.marker, point.elapsed);
      if (index % stride === 0 || index === frames.length - 1) points.push(point);
    }
    return { points, markers: Array.from(markers), peakRtt, lowestFairness, topShare };
  }, [frames]);

  useEffect(() => {
    if (!playing || finished) return;
    let previous = performance.now();
    const interval = window.setInterval(() => {
      const now = performance.now();
      const advance = (now - previous) * speed / 1000;
      previous = now;
      setTime(position => Math.min(duration, position + advance));
    }, 50);
    return () => window.clearInterval(interval);
  }, [duration, finished, playing, speed]);

  function seek(position: number) {
    setTime(Math.min(duration, Math.max(0, position)));
    setPlaying(false);
  }

  function togglePlayback() {
    if (finished) setTime(0);
    setPlaying(finished || !playing);
  }

  const activeFlow = frame.flows?.find(flow => flow.key === expandedFlow);
  return (
    <article className="replay">
      <div className="replay-title">
        <div><h2>{replay.title}</h2><p>{replay.source} · {frames.length.toLocaleString()} events · {clock(duration)}</p></div>
      </div>
      <div className="replay-layout">
      <div className="replay-stage">
        <div className="replay-legend"><span className="rtt-key">Latency (ms)</span><span className="fair-key">Fairness (0–1)</span></div>
        <ResponsiveContainer width="100%" height={290}>
          <LineChart data={chart.points} margin={{ top: 12, right: 8, bottom: 4, left: 4 }}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="elapsed" type="number" domain={[0, duration || 1]} tickFormatter={clock} stroke="var(--muted)" fontSize={12} />
            <YAxis yAxisId="rtt" width={48} stroke="var(--muted)" fontSize={12} />
            <YAxis yAxisId="fairness" orientation="right" domain={[0, 1]} width={36} stroke="var(--muted)" fontSize={12} />
            <Line yAxisId="rtt" dataKey="rtt" type="stepAfter" stroke="var(--rtt)" dot={false} isAnimationActive={false} strokeWidth={2} />
            <Line yAxisId="fairness" dataKey="fairness" type="stepAfter" stroke="var(--fair)" dot={false} isAnimationActive={false} strokeWidth={2} />
            {chart.markers.map(([name, at]) => <ReferenceLine key={name} yAxisId="rtt" x={at} stroke="var(--muted)" strokeDasharray="2 5" />)}
            <ReferenceLine yAxisId="rtt" x={time} stroke="var(--text)" />
          </LineChart>
        </ResponsiveContainer>
        <div className="transport">
          <input type="range" min={0} max={duration || 1} step="any" value={time}
            disabled={duration === 0} aria-label="Replay position" onKeyDown={event => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                seek(time + (event.key === "ArrowLeft" ? -1 : 1));
              }
            }} aria-valuetext={clock(time)}
            onChange={event => seek(Number(event.target.value))} />
          <div className="transport-controls">
            <button className="primary-control" onClick={togglePlayback} disabled={duration === 0}>
              {finished ? "Replay" : playing ? "Pause" : "Play"}
            </button>
            <button onClick={() => seek(0)} disabled={time === 0}>Restart</button>
            <button onClick={() => seek(time - 5)} disabled={time === 0}>−5s</button>
            <button onClick={() => seek(time + 5)} disabled={finished}>+5s</button>
            <span className="replay-clock">{clock(time)} / {clock(duration)}</span>
            <label className="speed-control">Speed <select value={speed} onChange={event => setSpeed(Number(event.target.value))}>
              {speeds.map(value => <option key={value} value={value}>{value}×</option>)}
            </select></label>
          </div>
        </div>
      </div>
        <aside className="incident-log" aria-label="Incident event log">
          <h3>Incident events</h3>
          {events.length === 0 ? <p>No incident markers in this capture.</p> : (
            <ol>
              {events.map((event, index) => (
                <li key={index}>
                  <button onClick={() => seek(event.elapsed)} className={event.elapsed <= time ? "event-reached" : undefined}>
                    <time>{clock(event.elapsed)}</time>
                    <span>{event.label}{event.detail && <small>{event.detail}</small>}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </aside>
      </div>
      <div className="replay-stats">
        <section><h3>At the playhead</h3>
          <dl>
            <dt>Observed RTT</dt><dd>{frame.rtt === null ? "Unavailable" : Math.round(frame.rtt) + " ms"}</dd>
            <dt>Fairness</dt><dd>{frame.fairness?.toFixed(3) ?? "Unavailable"}</dd>
            <dt>Recorded flow share</dt><dd>{frame.share === null ? "Unavailable" : frame.share.toFixed(1) + "%"}</dd>
            {frame.flowKey && <><dt>Recorded flow suffix</dt><dd>{frame.flowKey}</dd></>}
          </dl>
        </section>
        <section><h3>Recording summary</h3>
          <dl>
            <dt>Peak RTT</dt><dd>{chart.peakRtt === null ? "Unavailable" : Math.round(chart.peakRtt) + " ms"}</dd>
            <dt>Lowest fairness</dt><dd>{chart.lowestFairness?.toFixed(3) ?? "Unavailable"}</dd>
            <dt>Highest recorded share</dt><dd>{chart.topShare === null ? "Unavailable" : chart.topShare.toFixed(1) + "%"}</dd>
          </dl>
        </section>
      </div>
      {frame.flows && frame.flows.length > 0 && (
        <section className="replay-flows">
          <h3>Connections at the playhead</h3>
          {frame.flows.map(flow => (
            <button key={flow.key} aria-expanded={expandedFlow === flow.key}
              onClick={() => setExpandedFlow(expandedFlow === flow.key ? undefined : flow.key)}>
              <code>{flow.dst_ip}:{flow.dst_port}</code><span>{flow.traffic_type}</span>
            </button>
          ))}
          {activeFlow && <TCPInternalsPanel flow={activeFlow} />}
        </section>
      )}
    </article>
  );
}

export default function RecordingsTab({ recordings }: { recordings: Recording[] }) {
  const [captures, setCaptures] = useState<string[]>([]);
  const [replay, setReplay] = useState<Replay | null>(null);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    async function refreshCaptures() {
      try {
        const response = await fetch(MONITOR_URL + "/captures", { signal: controller.signal });
        const result = response.ok ? await response.json() : {};
        if (!controller.signal.aborted) setCaptures(result.captures ?? []);
      } catch {
        if (!controller.signal.aborted) setCaptures([]);
      }
    }
    void refreshCaptures();
    const interval = window.setInterval(refreshCaptures, 5000);
    return () => { controller.abort(); window.clearInterval(interval); };
  }, []);

  async function load(read: (signal: AbortSignal) => Promise<Replay>) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    try {
      const next = await read(controller.signal);
      if (!controller.signal.aborted) {
        setReplay(next);
        setRevision(value => value + 1);
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not open recording.");
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <section aria-label="Recording library">
      <div className="recording-toolbar">
        {replay && <button onClick={() => { request.current?.abort(); setPending(false); setError(""); setReplay(null); }}>← All recordings</button>}
        <label className="file-picker">
          Open .bin file
          <input type="file" accept=".bin" onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void load(() => openRecording(file));
          }} />
        </label>
      </div>
      {pending && <p role="status" className="library-message">Opening recording…</p>}
      {error && <p role="alert" className="library-message">{error}</p>}
      {replay ? <ReplayPlayer key={revision} replay={replay} /> : (
        <div className="recording-library">
          <h2>Saved captures</h2>
          {captures.length === 0 && <p className="library-message">No captures listed by the monitor. You can open a .bin file from disk.</p>}
          {captures.map(name => (
            <div className="recording-row" key={name}>
              <code>{name}</code>
              <button aria-label={"Replay " + name} onClick={() => void load(signal => loadCapture(name, signal))}>Open replay</button>
            </div>
          ))}
          <h2 className="sample-heading">Simulator recordings</h2>
          {recordings.length === 0 ? (
            <p className="library-message">Start the simulator for sample incidents, or open a capture saved by Prism.</p>
          ) : recordings.map(recording => (
            <div className="recording-row" key={recording.id}>
              <div><strong>{recording.label}</strong><p>{recording.severity} severity · {recording.events} events · {Math.round(recording.max_rtt)} ms peak</p></div>
              <button onClick={() => void load(signal => loadSample(recording, signal))}>Open replay <span aria-hidden="true">→</span></button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
