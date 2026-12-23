#include "tcp_state.h"
#include <iostream>
#include <iomanip>
#include <algorithm>
#include <cmath>

// ─── label + color helpers ────────────────────────────────────────────────────

std::string tcpStateLabel(TCPState s) {
    switch (s) {
        case TCPState::SLOW_START:    return "SLOW_START";
        case TCPState::CONG_AVOID:    return "CONG_AVOID";
        case TCPState::FAST_RECOVERY: return "FAST_RECOVERY";
        case TCPState::TIMEOUT:       return "TIMEOUT";
        default:                      return "UNKNOWN";
    }
}

std::string tcpStateColor(TCPState s) {
    switch (s) {
        case TCPState::SLOW_START:    return "#10B981"; // green
        case TCPState::CONG_AVOID:    return "#3B82F6"; // blue
        case TCPState::FAST_RECOVERY: return "#EF4444"; // red
        case TCPState::TIMEOUT:       return "#6B7280"; // gray
        default:                      return "#4E6380";
    }
}

// ─── private helpers ──────────────────────────────────────────────────────────

void TCPStateTracker::transitionTo(
    TCPFlowState& fs, TCPState next, double timestamp)
{
    if (fs.state == next) return;

    // accumulate time spent in the current state before leaving it
    if (timestamp > fs.state_entry_time) {
        double dur = timestamp - fs.state_entry_time;
        switch (fs.state) {
            case TCPState::SLOW_START:    fs.time_slow_start    += dur; break;
            case TCPState::CONG_AVOID:    fs.time_cong_avoid    += dur; break;
            case TCPState::FAST_RECOVERY: fs.time_fast_recovery += dur; break;
            default: break;
        }
    }

    fs.state            = next;
    fs.state_entry_time = timestamp;
}

void TCPStateTracker::recordHistory(TCPFlowState& fs, double timestamp)
{
    // relative time from first packet — keeps chart scale readable
    double rel_t = timestamp - fs.flow_start_time;

    if (!fs.history.empty()) {
        const CwndPoint& last = fs.history.back();
        double bif_delta = std::abs(fs.bytes_in_flight - last.bytes_in_flight);
        // only record if bytes_in_flight changed enough OR state changed
        if (bif_delta == 0 && fs.state == last.state) return;
    }

    // cap history — erase oldest point (O(n) but fine for 80 elements)
    if ((int)fs.history.size() >= MAX_HISTORY) {
        fs.history.erase(fs.history.begin());
    }

    fs.history.push_back({ rel_t, fs.bytes_in_flight, fs.state });
}

// ─── main update function ─────────────────────────────────────────────────────

void TCPStateTracker::update(const std::string& key, const PacketInfo& p, bool forward) {
    auto& flow = states[key];
    const double now = p.timestamp;
    if (flow.state == TCPState::UNKNOWN) {
        flow.flow_start_time = now;
        flow.last_packet_time = now;
        transitionTo(flow, TCPState::SLOW_START, now);
    }
    const int sender = forward ? 0 : 1;
    const int peer = 1 - sender;
    auto& tx = flow.directions[sender];
    auto& rx = flow.directions[peer];
    const double gap = now - flow.last_packet_time;
    flow.last_packet_time = now;

    if (p.is_rst) {
        flow.directions[0] = flow.directions[1] = {};
        flow.bytes_in_flight = 0;
        recordHistory(flow, now);
        return;
    }

    // An ACK refers to the opposite sequence space, even when this packet
    // carries data of its own. Ignore stale ACKs and unobserved ranges.
    if (p.is_ack && rx.initialized) {
        const auto advance = seqDiff(p.ack_num, rx.unacked);
        if (advance > 0 && seqDiff(p.ack_num, rx.next) <= 0) {
            rx.unacked = p.ack_num;
            rx.duplicate_acks = 0;
            if (flow.recovering == peer) {
                transitionTo(flow, flow.state == TCPState::TIMEOUT
                    ? TCPState::SLOW_START : TCPState::CONG_AVOID, now);
                flow.recovering = -1;
            }
        } else if (advance == 0 && rx.inFlight() && !p.payload_bytes &&
                   !p.is_syn && !p.is_fin && ++rx.duplicate_acks == DUP_ACK_THRESHOLD) {
            flow.ssthresh = std::max(rx.inFlight() / 2.0, 2 * MSS);
            flow.recovering = peer;
            ++flow.fast_recoveries;
            transitionTo(flow, TCPState::FAST_RECOVERY, now);
        }
    }

    if (p.payload_bytes) {
        const uint32_t start = p.seq_num + p.is_syn;
        const uint32_t end = start + p.payload_bytes;
        if (!tx.initialized) {
            tx.initialized = true;
            tx.unacked = start;
            tx.next = end;
        } else if (seqDiff(end, tx.next) > 0) {
            tx.next = end;
        } else if (seqDiff(end, tx.unacked) > 0) {
            ++flow.retransmissions;
            // A quiet connection alone is not evidence of a timeout.
            if (gap > RTO_TIMEOUT_S && gap < RTO_MAX_GAP_S) {
                flow.ssthresh = std::max(tx.inFlight() / 2.0, 2 * MSS);
                tx.duplicate_acks = 0;
                flow.recovering = sender;
                ++flow.timeouts_count;
                transitionTo(flow, TCPState::TIMEOUT, now);
            }
        }
    }
    flow.bytes_in_flight = double(tx.inFlight()) + rx.inFlight();
    if (flow.state == TCPState::SLOW_START &&
        std::max(tx.inFlight(), rx.inFlight()) >= flow.ssthresh)
        transitionTo(flow, TCPState::CONG_AVOID, now);
    recordHistory(flow, now);
}

// ─── accessors ────────────────────────────────────────────────────────────────

const TCPFlowState* TCPStateTracker::getState(const std::string& key) const {
    auto it = states.find(key);
    return (it != states.end()) ? &it->second : nullptr;
}

const std::unordered_map<std::string, TCPFlowState>&
TCPStateTracker::getAllStates() const {
    return states;
}

// ─── terminal summary ─────────────────────────────────────────────────────────

void TCPStateTracker::printSummary() const {
    std::cout << "\n========== TCP CONGESTION STATE MACHINE ==========\n";
    std::cout << std::left
              << std::setw(42) << "Flow"
              << std::setw(16) << "State"
              << std::setw(12) << "BIF (KB)"
              << std::setw(8)  << "Retr"
              << std::setw(8)  << "FRec"
              << "Timeouts\n";
    std::cout << std::string(95, '-') << "\n";

    for (const auto& [key, fs] : states) {
        if (fs.state == TCPState::UNKNOWN) continue;
        std::cout << std::left
                  << std::setw(42) << key.substr(0, 41)
                  << std::setw(16) << tcpStateLabel(fs.state)
                  << std::setw(12) << std::fixed << std::setprecision(1)
                                   << fs.bytes_in_flight / 1024.0
                  << std::setw(8)  << fs.retransmissions
                  << std::setw(8)  << fs.fast_recoveries
                  << fs.timeouts_count << "\n";
    }
    std::cout << "==================================================\n";
}
