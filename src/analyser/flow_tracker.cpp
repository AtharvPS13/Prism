#include "flow_tracker.h"
#include <iostream>
#include <iomanip>
#include <cmath>

// builds a unique string key for a flow from its 5-tuple
// we sort src and dst so that A->B and B->A map to the same flow
// because both directions are part of the same TCP connection
std::string FlowTracker::makeFlowKey(const std::string& src_ip,
                                      const std::string& dst_ip,
                                      int src_port, int dst_port)
{
    if (src_ip < dst_ip || (src_ip == dst_ip && src_port < dst_port))
        return src_ip + ":" + std::to_string(src_port) +
               "<->" + dst_ip + ":" + std::to_string(dst_port);
    return dst_ip + ":" + std::to_string(dst_port) +
           "<->" + src_ip + ":" + std::to_string(src_port);
}

// Compare TCP sequence numbers across the 32-bit wrap boundary.
static bool before(uint32_t a, uint32_t b) {
    return static_cast<int32_t>(a - b) < 0;
}

const FlowStats& FlowTracker::processPacket(const std::string& key, const PacketInfo& p) {
    auto& flow = flows[key];
    if (!flow.packet_count) {
        flow.src_ip = p.src_ip;
        flow.dst_ip = p.dst_ip;
        flow.src_port = p.src_port;
        flow.dst_port = p.dst_port;
        flow.first_seen = p.timestamp;
    }
    flow.last_seen = p.timestamp;
    flow.total_bytes += p.size_bytes;
    ++flow.packet_count;
    flow.new_rtt.reset();

    // Keep one outstanding probe in the original direction. Mixing in
    // local ACK delays for downloads would distort a client's RTT.
    auto& pending = flow.pending;
    if (p.is_rst || (pending && p.timestamp - pending->timestamp >= 10))
        pending.reset();
    if (p.is_rst) return flow;

    if (flow.forward(p) && (p.is_syn || p.payload_bytes)) {
        const uint32_t end = p.seq_num + p.payload_bytes + p.is_syn + p.is_fin;
        const bool overlap = flow.highest_end && before(p.seq_num, *flow.highest_end);
        if (overlap && pending && before(p.seq_num, pending->end) &&
            before(pending->seq, end)) {
            // A retransmission makes the ACK's send time ambiguous.
            pending.reset();
        }
        if (!overlap && !pending) pending = PendingPacket{p.seq_num, end, p.timestamp};
        if (!flow.highest_end || before(*flow.highest_end, end)) flow.highest_end = end;
    } else if (!flow.forward(p) && p.is_ack && pending &&
               !before(p.ack_num, pending->end) &&
               !before(*flow.highest_end, p.ack_num)) {
        const double ms = (p.timestamp - pending->timestamp) * 1000.0;
        pending.reset();
        if (ms > 0 && ms < 10000) {
            flow.new_rtt = ms;
            flow.bufferbloat = flow.rtt_samples >= 3 && ms > 3 * flow.avg_rtt;
            flow.avg_rtt += (ms - flow.avg_rtt) / ++flow.rtt_samples;
            if (ms > flow.max_rtt) flow.max_rtt = ms;
        }
    }
    return flow;
}

const std::unordered_map<std::string, FlowStats>& FlowTracker::getFlows() const
{
    return flows;
}

void FlowTracker::printSummary() const
{
    std::cout << "\n========== FLOW SUMMARY ==========\n";
    std::cout << std::left
              << std::setw(22) << "Flow"
              << std::setw(10) << "Packets"
              << std::setw(12) << "Bytes"
              << std::setw(12) << "Avg RTT"
              << std::setw(12) << "Max RTT"
              << "Bufferbloat\n";
    std::cout << std::string(80, '-') << "\n";

    for (const auto& [key, flow] : flows) {
        std::cout << std::left
                  << std::setw(22) << key
                  << std::setw(10) << flow.packet_count
                  << std::setw(12) << flow.total_bytes
                  << std::setw(12) << (flow.rtt_samples > 0
                                       ? std::to_string((int)flow.avg_rtt) + "ms"
                                       : "n/a")
                  << std::setw(12) << (flow.rtt_samples > 0
                                       ? std::to_string((int)flow.max_rtt) + "ms"
                                       : "n/a")
                  << (flow.bufferbloat ? "YES ⚠" : "no") << "\n";
    }
    std::cout << "==================================\n";
}
