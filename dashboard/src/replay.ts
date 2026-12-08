import type { Flow, Recording, Snapshot } from "./monitorTypes";
import { MONITOR_URL } from "./useMonitor";

export interface ReplayFrame {
  elapsed: number;
  rtt: number | null;
  fairness: number | null;
  share: number | null;
  marker?: string;
  flowKey?: string;
  flows?: Flow[];
}

export interface Replay {
  title: string;
  source: string;
  frames: ReplayFrame[];
}

export async function loadSample(recording: Recording, signal: AbortSignal): Promise<Replay> {
  const response = await fetch(MONITOR_URL + "/anomalies/" + encodeURIComponent(recording.id), { signal });
  if (!response.ok) throw new Error("The simulator could not open this recording.");
  const { frames }: { frames: Snapshot[] } = await response.json();
  if (!frames?.length) throw new Error("This recording contains no frames.");

  return {
    title: recording.label,
    source: "Simulator",
    frames: frames.map((frame, index) => ({
      elapsed: frame.timestamp - frames[0].timestamp,
      rtt: Math.max(0, ...frame.flows.map(flow => flow.avg_rtt_ms)) || null,
      fairness: frame.fairness_index,
      share: frame.hog_percent,
      marker: frame.phase && frame.phase !== frames[index - 1]?.phase ? frame.phase : undefined,
      flows: frame.flows,
    })),
  };
}

// Native NetworkEvent is packed as timestamp, type, 13 key bytes, and metric.
export async function openRecording(file: Blob & { name: string }): Promise<Replay> {
  const headerSize = 8;
  const eventSize = 30;
  const maxEvents = 1_000_000;
  if (file.size < headerSize + eventSize || file.size > headerSize + maxEvents * eventSize) {
    throw new Error("This file is empty, too large, or is not a Prism recording.");
  }

  const view = new DataView(await file.arrayBuffer());
  const count = view.getUint32(0, true);
  if (view.getUint32(4, true) !== 0 || count === 0 || view.byteLength !== headerSize + count * eventSize) {
    throw new Error("The recording header does not match the file length.");
  }

  const decoder = new TextDecoder();
  const startedAt = view.getFloat64(headerSize, true);
  const frames: ReplayFrame[] = [];
  let previous: ReplayFrame = { elapsed: 0, rtt: null, fairness: null, share: null };
  for (let index = 0; index < count; index++) {
    const offset = headerSize + index * eventSize;
    const timestamp = view.getFloat64(offset, true);
    const type = view.getUint8(offset + 8);
    const metric = view.getFloat64(offset + 22, true);
    const elapsed = timestamp - startedAt;
    if (!Number.isFinite(elapsed) || !Number.isFinite(metric) || type < 1 || type > 5) {
      throw new Error("The recording contains an invalid event.");
    }
    const frame: ReplayFrame = { ...previous, elapsed: Math.max(previous.elapsed, elapsed), marker: undefined };
    switch (type) {
      case 1:
      case 3: {
        frame.rtt = metric;
        const keyBytes = new Uint8Array(view.buffer, offset + 9, 13);
        frame.flowKey = decoder.decode(keyBytes).split("\0")[0];
        if (type === 3) frame.marker = "Bufferbloat";
        break;
      }
      case 2: frame.fairness = metric; break;
      case 4: frame.share = metric; break;
      case 5: frame.marker = "Anomaly detected"; break;
    }
    frames.push(frame);
    previous = frame;
  }
  return { title: file.name, source: "Local capture", frames };
}

export function frameAt(frames: ReplayFrame[], elapsed: number) {
  let low = 0;
  let high = frames.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (frames[middle].elapsed <= elapsed) low = middle + 1;
    else high = middle;
  }
  return frames[Math.max(0, low - 1)];
}

export async function loadCapture(name: string, signal: AbortSignal): Promise<Replay> {
  const response = await fetch(MONITOR_URL + "/captures/" + encodeURIComponent(name), { signal });
  if (!response.ok) throw new Error("The saved capture is no longer available.");
  const blob = await response.blob();
  return openRecording(new File([blob], name));
}

export function incidentEvents(frames: ReplayFrame[]) {
  const events: { elapsed: number; label: string; detail?: string }[] = [];
  let previous: ReplayFrame | undefined;
  let lastBufferbloat = -Infinity;
  for (const frame of frames) {
    // Native captures can flag bufferbloat on every packet. Collapse consecutive flags.
    if (frame.marker && (frame.marker !== "Bufferbloat" || frame.elapsed - lastBufferbloat >= 5)) {
      if (frame.marker === "Bufferbloat") lastBufferbloat = frame.elapsed;
      events.push({ elapsed: frame.elapsed, label: frame.marker,
        detail: frame.marker === "Bufferbloat" && frame.rtt !== null ? Math.round(frame.rtt) + " ms RTT" : undefined });
    }
    if (previous && previous.fairness !== null && frame.fairness !== null) {
      if (previous.fairness >= 0.6 && frame.fairness < 0.6) {
        events.push({ elapsed: frame.elapsed, label: "Fairness fell below 0.60", detail: frame.fairness.toFixed(3) });
      } else if (previous.fairness < 0.6 && frame.fairness >= 0.6) {
        events.push({ elapsed: frame.elapsed, label: "Fairness returned to 0.60 or higher", detail: frame.fairness.toFixed(3) });
      }
    }
    previous = frame;
  }
  return events;
}
