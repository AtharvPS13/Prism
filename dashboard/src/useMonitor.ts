import { useEffect, useState } from "react";
import type { HistoryPoint, Recording, Snapshot } from "./monitorTypes";

export const MONITOR_URL = "http://localhost:8080";
const POLL_INTERVAL_MS = 2_000;
const HISTORY_LIMIT = 80;

function appendPoint<T>(history: T[], point: T): T[] {
  return [...history.slice(-(HISTORY_LIMIT - 1)), point];
}

export default function useMonitor() {
  const [data,          setData]          = useState<Snapshot|null>(null);
  const [error,         setError]         = useState("");
  const [lastUpdate,    setLastUpdate]    = useState("");
  const [isLive,        setIsLive]        = useState(false);
  const [history,       setHistory]       = useState<HistoryPoint[]>([]);
  const [recordings,    setRecordings]    = useState<Recording[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let loadedRecordings = false;

    async function loadRecordings() {
      try {
        const response = await fetch(MONITOR_URL + "/anomalies", { signal: controller.signal });
        if (!response.ok) return;
        const result = await response.json();
        if (controller.signal.aborted) return;
        setRecordings(result.recordings ?? []);
        loadedRecordings = true;
      } catch {
        // Try again after the next successful snapshot.
      }
    }

    async function poll() {
      try {
        const response = await fetch(MONITOR_URL, { signal: controller.signal });
        if (!response.ok) throw new Error("Snapshot request failed");
        const snapshot: Snapshot = await response.json();
        if (controller.signal.aborted) return;

        const t = new Date().toLocaleTimeString("en", { hour12: false });
        const maxRtt = (snapshot.flows ?? []).reduce((max, flow) => Math.max(max, flow.avg_rtt_ms), 0);
        const point = {
          t,
          rtt: Math.round(maxRtt),
          fair: Number((snapshot.fairness_index ?? 1).toFixed(3)),
        };
        setData(snapshot);
        if (!loadedRecordings) void loadRecordings();
        setError("");
        setIsLive(true);
        setLastUpdate(t);

        setHistory(history => appendPoint(history, point));
      } catch {
        if (controller.signal.aborted) return;
        loadedRecordings = false;
        setRecordings([]);
        setError("Cannot reach monitor on localhost:8080");
        setIsLive(false);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, POLL_INTERVAL_MS);
      }
    }

    poll();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, []);

  return { data, error, lastUpdate, isLive, history, recordings };
}
