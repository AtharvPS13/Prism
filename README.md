# Prism

Prism is a passive TCP network monitor for Linux and WSL2. It reads traffic visible to a network interface or a saved PCAP, then shows what it observed in a browser. Use it to find which connections account for most of the traffic, inspect latency and congestion signals, and replay the events around an anomaly.

The monitor reads existing traffic without sending probes or logging into the router. It can only report on packets visible to the selected interface.

## What you can inspect

| View | What it shows |
| --- | --- |
| Latency | Round-trip time (RTT) samples from TCP handshakes and acknowledged data, shown per connection and over time. |
| Bandwidth fairness | Jain's fairness index across observed flows. The score approaches 1 when flows account for similar byte counts. Prism also shows the largest flow's share of those bytes. |
| TCP connections | Endpoints, bytes, packets, average RTT, and an estimated traffic type. Search by address or port, filter by traffic type, and sort by RTT, bytes, or packets. |
| TCP details | Estimated congestion state, loss signals, and a chart of bytes in flight. Open a connection row to inspect it. |
| Topology | Estimated hop counts and OS guesses based on observed IP TTL values. |
| Recordings | Saved anomaly captures and simulator incidents, with a replay chart, clickable event log, and summary. |

## Run the demo

Install Python 3 and Node.js. From the repository root, start the mock backend:

```sh
python mock_backend.py
```

In a second terminal, start the dashboard:

```sh
cd dashboard
npm ci
npm start
```

Open [localhost:3000](http://localhost:3000). The simulator serves traffic on port 8080 and includes three sample incidents under **Recordings**. Try **Gaming Congestion**, then click a timestamp in **Incident events** to jump to it.

## Capture traffic or read a PCAP

On Linux or WSL2, install the build dependencies. Run these commands from the repository root:

```sh
sudo apt install g++ cmake libpcap-dev
cmake -S . -B build
cmake --build build
```

Stop the mock backend before starting the C++ monitor, since both use port 8080. To monitor a live interface:

```sh
sudo ./build/network_monitor --live eth0
```

Replace `eth0` with the interface you want to watch. To read the bundled `data/sample.pcap` instead, run `./build/network_monitor` with no arguments. Keep the dashboard running in the other terminal.

## Record and replay an incident

Prism keeps recent events in a ring buffer. When it detects a large RTT spike, low fairness across multiple flows, or a bufferbloat signal, it writes recent events to an `anomaly_*.bin` file in the monitor's working directory. The recording covers the events retained at the time of the trigger. Its duration depends on the rate of traffic.

When the C++ monitor is running, **Recordings → Saved captures** lists files from that directory. Choose **Open replay** to load one. You can also choose **Open .bin file** to read a file from disk, even with the backend stopped. Files opened from disk stay in the browser.

Use the scrubber, the five-second skip controls, or an entry in **Incident events** to move through the recording. The event log shows recorded flags and crossings of the 0.60 fairness threshold when the data contains them. The values at the playhead reflect the selected time, and the summary covers the entire recording.

To replay from the terminal:

```sh
./build/network_monitor --replay anomaly_2004_05_13_10_17_10.bin --speed 1
```

## How it works

```text
Live interface or PCAP
        |
        v
libpcap -> TCP flow tracking, fairness, traffic classification, TTL, TCP state
        |
        +--> Recent events -> ring buffer -> anomaly_*.bin
        |
        +--> JSON snapshots on localhost:8080 -> React dashboard
```

The capture callback updates the analysers for each TCP packet. During capture, the C++ monitor publishes a snapshot every ten TCP packets. The dashboard polls for updates about every two seconds. Replay runs in the browser using recorded event times, so playback speed and seeking are independent of live polling.

| Path | Responsibility |
| --- | --- |
| `src/capture/` | Reads packets through libpcap and extracts header fields. |
| `src/analyser/` | Tracks flows, RTT, fairness, traffic type, TTL, and inferred TCP state. |
| `src/recorder/` | Keeps recent events, writes binary captures, and implements CLI replay. |
| `src/emitter/` | Serves snapshots and saved captures over the local HTTP connection. |
| `dashboard/src/` | React views, filtering, charts, and browser replay. |
| `mock_backend.py` | Generates simulated traffic and sample recordings. |

## Reading the results

- Prism matches an opening SYN or data in the first observed direction with a returning ACK. It skips ambiguous retransmissions. Delayed ACKs can increase the estimate. A flow can have traffic and still have no RTT measurement.
- The capture average is the total TCP frame size in bits divided by the time between the first and last TCP packets. Fairness uses cumulative observed bytes per flow. The top share describes the busiest flow among the traffic Prism has observed.
- Bytes in flight are a proxy for the congestion window. Prism estimates congestion state from the packets it sees.
- Bufferbloat flags are based on latency patterns. They are a starting point for investigating congestion.
- Native recordings store event timestamps and selected metrics. A recording may have no RTT or flow-share samples, and some recorded flow keys are shortened.

## Tests

Run the dashboard tests from `dashboard/`:

```sh
npm test -- --watchAll=false --runInBand
```

After building the C++ project, run `ctest --test-dir build -V`. The tests check TCP sequence wraparound, cumulative and duplicate ACKs, retransmissions, and timeouts. The single-producer, single-consumer ring holds 200,000 packed 30-byte events in 6,000,000 bytes of slot storage, plus fixed bookkeeping. Tests verify every slot, 10,000 ordered concurrent transfers, and a 600,000-write stress run where a slow reader may skip overwritten events.

## License

[MIT](LICENSE)
