#include "analyser/flow_tracker.h"
#include "analyser/tcp_state.h"
#include <cmath>
#include <stdexcept>

static void check(bool ok, const char* message) {
    if (!ok) throw std::runtime_error(message);
}

int main() {
    FlowTracker tracker;
    TCPStateTracker tcp;
    const auto key = FlowTracker::makeFlowKey("127.0.0.1", "127.0.0.1", 1234, 80);
    check(key == FlowTracker::makeFlowKey("127.0.0.1", "127.0.0.1", 80, 1234),
          "reverse packets must share a flow even on loopback");

    auto send = [&](bool client, double t, uint32_t seq, uint32_t ack,
                    uint32_t payload = 0, bool syn = false) {
        PacketInfo p;
        p.src_ip = p.dst_ip = "127.0.0.1";
        p.src_port = client ? 1234 : 80;
        p.dst_port = client ? 80 : 1234;
        p.timestamp = t;
        p.seq_num = seq;
        p.ack_num = ack;
        p.is_syn = syn;
        p.is_ack = !syn || !client;
        p.payload_bytes = payload;
        p.size_bytes = 66 + payload;
        const auto& flow = tracker.processPacket(key, p);
        tcp.update(key, p, flow.forward(p));
    };

    send(true, 0, UINT32_MAX, 0, 0, true);
    send(false, .025, 500, 0, 0, true);
    send(true, .03, 0, 501);
    const auto& flow = tracker.getFlows().at(key);
    const auto& state = *tcp.getState(key);
    check(flow.rtt_samples == 1 && std::abs(flow.avg_rtt - 25) < .001, "SYN wrap RTT");
    check(state.bytes_in_flight == 0 && state.retransmissions == 0, "header-only packets");

    send(true, .04, 0, 501, 100);
    send(true, .05, 100, 100, 200);
    check(flow.rtt_samples == 1 && state.bytes_in_flight == 300, "ignore same-side ACK");
    send(false, .08, 501, 300, 500);
    check(flow.rtt_samples == 2 && std::abs(flow.avg_rtt - 32.5) < .001, "cumulative ACK");
    check(state.bytes_in_flight == 500, "piggybacked ACK with reverse data");
    for (int i = 0; i < 3; ++i) send(true, .09 + .01 * i, 300, 501);
    check(state.state == TCPState::FAST_RECOVERY && state.fast_recoveries == 1, "duplicate ACKs");
    send(true, .13, 300, 1001);
    check(state.state == TCPState::CONG_AVOID && state.bytes_in_flight == 0, "recovery exit");

    send(true, 5, 300, 1001, 50);
    check(state.timeouts_count == 0, "application idle time is not a timeout");
    send(true, 9, 300, 1001, 50);
    check(state.state == TCPState::TIMEOUT && state.retransmissions == 1, "late retransmission");
    send(false, 9.02, 1001, 350);
    check(state.state == TCPState::SLOW_START && flow.rtt_samples == 2, "ambiguous RTT excluded");

    for (int i = 0; i < 3; ++i) {
        send(true, 10 + i, 350 + i * 50, 1001, 50);
        send(false, 10 + i + (i == 2 ? .300 : .02), 1001, 400 + i * 50);
    }
    check(flow.bufferbloat && flow.rtt_samples == 5, "spike relative to prior baseline");
    check(std::abs(flow.max_rtt - 300) < .001, "peak RTT");
}
