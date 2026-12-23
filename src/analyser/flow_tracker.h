#pragma once
#include "capture/packet_capture.h"
#include <optional>
#include <string>
#include <unordered_map>

struct PendingPacket {
    uint32_t seq;
    uint32_t end;
    double timestamp;
};

struct FlowStats {
    std::string src_ip, dst_ip;
    int src_port = 0, dst_port = 0;
    uint64_t total_bytes = 0;
    uint64_t packet_count = 0;
    double first_seen = 0, last_seen = 0;
    double avg_rtt = 0, max_rtt = 0;
    uint64_t rtt_samples = 0;
    bool bufferbloat = false;
    std::optional<double> new_rtt;
    std::optional<PendingPacket> pending;
    std::optional<uint32_t> highest_end;

    bool forward(const PacketInfo& p) const {
        return p.src_ip == src_ip && p.src_port == src_port;
    }
};

class FlowTracker {
public:
    const FlowStats& processPacket(const std::string& key, const PacketInfo& packet);
    const std::unordered_map<std::string, FlowStats>& getFlows() const;
    void printSummary() const;
    static std::string makeFlowKey(const std::string& src_ip, const std::string& dst_ip,
                                   int src_port, int dst_port);
private:
    std::unordered_map<std::string, FlowStats> flows;
};
