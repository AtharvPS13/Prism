/** @jest-environment node */
import { readFileSync, readdirSync } from "fs";
import { resolve } from "path";
import { frameAt, openRecording, incidentEvents } from "./replay";

function asFile(data: Uint8Array, name: string): File {
  const bytes = Uint8Array.from(data);
  return { name, size: bytes.byteLength, arrayBuffer: async () => bytes.buffer } as File;
}

test("opens every bundled native recording and seeks to the last event", async () => {
  const root = resolve(process.cwd(), "..");
  const files = readdirSync(root).filter(name => /^anomaly_.*\.bin$/.test(name));
  expect(files.length).toBeGreaterThan(0);
  for (const name of files) {
    const recording = await openRecording(asFile(readFileSync(resolve(root, name)), name));
    expect(recording.frames[0].elapsed).toBe(0);
    const finalFrame = recording.frames[recording.frames.length - 1];
    expect(frameAt(recording.frames, finalFrame.elapsed)).toBe(finalFrame);
  }
});

test("rejects a truncated event file", async () => {
  const bytes = new Uint8Array(38);
  new DataView(bytes.buffer).setUint32(0, 2, true);
  await expect(openRecording(asFile(bytes, "truncated.bin"))).rejects.toThrow("file length");
});

test("logs fairness crossings and collapses repeated bufferbloat flags", () => {
  const frame = { elapsed: 0, rtt: 120, fairness: 0.8, share: null };
  const events = incidentEvents([
    frame,
    { ...frame, elapsed: 1, fairness: 0.5, marker: "Bufferbloat" },
    { ...frame, elapsed: 2, fairness: 0.5, marker: "Bufferbloat" },
    { ...frame, elapsed: 7, marker: "Anomaly detected" },
  ]);
  expect(events.map(event => [event.elapsed, event.label])).toEqual([
    [1, "Bufferbloat"],
    [1, "Fairness fell below 0.60"],
    [7, "Anomaly detected"],
    [7, "Fairness returned to 0.60 or higher"],
  ]);
});
