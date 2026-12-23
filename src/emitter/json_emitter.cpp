#include "json_emitter.h"
#include <sstream>
#include <iomanip>
#include <string>
#include <thread>
#include <mutex>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <algorithm>
#include <regex>
#include <vector>
#include <cctype>

static std::mutex  snapshot_mutex;
static std::string latest_snapshot =
    "{\"timestamp\":0,\"fairness_index\":1.0,\"total_flows\":0,"
    "\"worst_hog\":\"\",\"hog_percent\":0.0,\"flows\":[],\"hosts\":[]}";

// ─── JSON string escaping ─────────────────────────────────────────────────────

static std::string jsonStr(const std::string& s) {
    std::string out = "\"";
    for (char c : s) {
        if      (c == '"')  out += "\\\"";
        else if (c == '\\') out += "\\\\";
        else if (c == '\n') out += "\\n";
        else                out += c;
    }
    out += "\"";
    return out;
}

// ─── buildJson ────────────────────────────────────────────────────────────────

std::string buildJson(
    const std::unordered_map<std::string, FlowStats>& flows,
    const FairnessReport&    report,
    const TrafficClassifier& classifier,
    const TopologyInferrer&  topology,
    const TCPStateTracker&   tcp_tracker)
{
    std::ostringstream j;
    j << std::fixed << std::setprecision(3);

    j << "{\n";
    j << "  \"timestamp\": "      << (double)time(nullptr)    << ",\n";
    j << "  \"fairness_index\": " << report.index             << ",\n";
    j << "  \"total_flows\": "    << report.total_flows        << ",\n";
    j << "  \"worst_hog\": "      << jsonStr(report.worst_hog)<< ",\n";
    j << "  \"hog_percent\": "    << report.hog_percent        << ",\n";

    // Count all observed TCP frame bytes over the same capture interval.
    double first = 0, last = 0;
    uint64_t bytes = 0;
    for (const auto& [key, flow] : flows) {
        if (!bytes || flow.first_seen < first) first = flow.first_seen;
        last = std::max(last, flow.last_seen);
        bytes += flow.total_bytes;
    }
    j << "  \"avg_bps\": ";
    if (last > first) j << bytes * 8.0 / (last - first);
    else j << "null";
    j << ",\n";

    // ── flows ──────────────────────────────────────────────────────────────
    j << "  \"flows\": [\n";
    bool first_flow = true;
    for (const auto& [key, flow] : flows) {
        if (!first_flow) j << ",\n";
        first_flow = false;

        j << std::setprecision(3);
        ClassificationResult cls = classifier.classify(key);

        // look up TCP state for this flow (may be null if not yet tracked)
        const TCPFlowState* tcp = tcp_tracker.getState(key);

        j << "    {\n";
        j << "      \"key\": "          << jsonStr(key)          << ",\n";
        j << "      \"src_ip\": "       << jsonStr(flow.src_ip)  << ",\n";
        j << "      \"dst_ip\": "       << jsonStr(flow.dst_ip)  << ",\n";
        j << "      \"src_port\": "     << flow.src_port          << ",\n";
        j << "      \"dst_port\": "     << flow.dst_port          << ",\n";
        j << "      \"bytes\": "        << flow.total_bytes       << ",\n";
        j << "      \"packets\": "      << flow.packet_count      << ",\n";
        j << "      \"rtt_samples\": " << flow.rtt_samples << ",\n";
        j << "      \"avg_rtt_ms\": "
          << (flow.rtt_samples > 0 ? flow.avg_rtt : -1.0)        << ",\n";
        j << "      \"max_rtt_ms\": "
          << (flow.rtt_samples > 0 ? flow.max_rtt : -1.0)        << ",\n";
        j << "      \"bufferbloat\": "
          << (flow.bufferbloat ? "true" : "false")                << ",\n";
        j << "      \"is_hog\": "
          << (key == report.worst_hog ? "true" : "false")         << ",\n";
        j << "      \"traffic_type\": " << jsonStr(cls.label)    << ",\n";
        j << "      \"confidence\": "
          << (int)(cls.confidence * 100)                          << ",\n";
        j << "      \"reason\": "       << jsonStr(cls.reason)   << ",\n";

        // ── TCP congestion state ─────────────────────────────────────────
        if (tcp && tcp->state != TCPState::UNKNOWN) {
            j << "      \"tcp_state\": "
              << jsonStr(tcpStateLabel(tcp->state))               << ",\n";
            j << "      \"tcp_state_color\": "
              << jsonStr(tcpStateColor(tcp->state))               << ",\n";
            j << "      \"bytes_in_flight\": "
              << std::setprecision(0) << tcp->bytes_in_flight     << ",\n";
            j << "      \"retransmissions\": "  << tcp->retransmissions   << ",\n";
            j << "      \"fast_recoveries\": "  << tcp->fast_recoveries   << ",\n";
            j << "      \"timeouts_count\": "   << tcp->timeouts_count    << ",\n";
            j << "      \"time_slow_start\": "
              << std::setprecision(1) << tcp->time_slow_start             << ",\n";
            j << "      \"time_cong_avoid\": "
              << tcp->time_cong_avoid                                      << ",\n";
            j << "      \"time_fast_recovery\": "
              << tcp->time_fast_recovery                                   << ",\n";

            // sawtooth history: compact array of [rel_t, bif_kb, state_label]
            j << "      \"cwnd_history\": [";
            bool first_pt = true;
            for (const auto& pt : tcp->history) {
                if (!first_pt) j << ",";
                first_pt = false;
                j << "[" << std::setprecision(2) << pt.t
                  << "," << std::setprecision(1) << (pt.bytes_in_flight / 1024.0)
                  << "," << jsonStr(tcpStateLabel(pt.state))
                  << "]";
            }
            j << "]\n";
        } else {
            // no TCP state yet — provide safe defaults
            j << "      \"tcp_state\": \"UNKNOWN\",\n";
            j << "      \"tcp_state_color\": \"#4E6380\",\n";
            j << "      \"bytes_in_flight\": 0,\n";
            j << "      \"retransmissions\": 0,\n";
            j << "      \"fast_recoveries\": 0,\n";
            j << "      \"timeouts_count\": 0,\n";
            j << "      \"time_slow_start\": 0.0,\n";
            j << "      \"time_cong_avoid\": 0.0,\n";
            j << "      \"time_fast_recovery\": 0.0,\n";
            j << "      \"cwnd_history\": []\n";
        }
        j << "    }";
    }
    j << "\n  ],\n";

    // ── topology hosts ─────────────────────────────────────────────────────
    j << "  \"hosts\": [\n";
    bool first_host = true;
    for (const auto& [ip, host] : topology.getHosts()) {
        if (!first_host) j << ",\n";
        first_host = false;
        j << "    {\n";
        j << "      \"ip\": "        << jsonStr(ip)              << ",\n";
        j << "      \"ttl\": "       << host.observed_ttl        << ",\n";
        j << "      \"hops\": "      << host.hops                << ",\n";
        j << "      \"os_guess\": "  << jsonStr(host.os_guess)   << ",\n";
        j << "      \"proximity\": " << jsonStr(host.proximity)  << ",\n";
        j << "      \"packets\": "   << host.packet_count        << "\n";
        j << "    }";
    }
    j << "\n  ]\n}";

    return j.str();
}

// ─── HTTP server ──────────────────────────────────────────────────────────────

void updateSnapshot(const std::string& json) {
    std::lock_guard<std::mutex> lock(snapshot_mutex);
    latest_snapshot = json;
}

// The recorder writes to the monitor's working directory.
static bool isCaptureName(const std::string& name) {
    static const std::regex pattern(R"(anomaly_[0-9]{4}_[0-9]{2}_[0-9]{2}_[0-9]{2}_[0-9]{2}_[0-9]{2}[.]bin)");
    return std::regex_match(name, pattern);
}

static std::string listCaptures() {
    namespace fs = std::filesystem;
    std::vector<std::string> names;
    std::error_code error;
    for (fs::directory_iterator it(".", error), end; !error && it != end; it.increment(error)) {
        const auto name = it->path().filename().string();
        std::error_code statusError;
        if (isCaptureName(name) && fs::is_regular_file(it->symlink_status(statusError))) {
            names.push_back(name);
        }
    }
    std::sort(names.rbegin(), names.rend());
    std::string result = "{\"captures\":[";
    for (const auto& name : names) {
        if (result.back() != '[') result += ',';
        result += jsonStr(name);
    }
    return result + "]}";
}

static bool readCapture(const std::string& name, std::string& body) {
    namespace fs = std::filesystem;
    std::error_code error;
    if (!isCaptureName(name) || !fs::is_regular_file(fs::symlink_status(name, error))) return false;

    std::ifstream input(name, std::ios::binary | std::ios::ate);
    const auto size = input.tellg();
    if (size < 38 || size > 30000008) return false;
    input.seekg(0);
    body.resize(static_cast<size_t>(size));
    return static_cast<bool>(input.read(body.data(), static_cast<std::streamsize>(size)));
}

static void serverLoop(int port) {
    int server_fd = socket(AF_INET, SOCK_STREAM, 0);
    if (server_fd < 0) return;

    int opt = 1;
    setsockopt(server_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));

    struct sockaddr_in addr{};
    addr.sin_family      = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port        = htons(port);

    if (bind(server_fd, (struct sockaddr*)&addr, sizeof(addr)) < 0) return;
    listen(server_fd, 10);

    while (true) {
        int client_fd = accept(server_fd, nullptr, nullptr);
        if (client_fd < 0) continue;

        char buf[1024] = {};
        if (read(client_fd, buf, sizeof(buf) - 1) <= 0) {
            close(client_fd);
            continue;
        }

        std::istringstream request(buf);
        std::string method, path;
        request >> method >> path;

        std::string body;
        const bool captureRequest = path == "/captures" || path.rfind("/captures/", 0) == 0;
        std::string origin;
        std::string line;
        std::getline(request, line);
        while (std::getline(request, line) && line != "\r" && !line.empty()) {
            const auto colon = line.find(':');
            if (colon == std::string::npos) continue;
            std::string key = line.substr(0, colon);
            std::transform(key.begin(), key.end(), key.begin(), [](unsigned char c) { return std::tolower(c); });
            if (key == "origin") {
                std::istringstream value(line.substr(colon + 1));
                value >> origin;
                break;
            }
        }
        const bool localOrigin = origin == "http://localhost:3000" || origin == "http://127.0.0.1:3000";
        std::string status = "200 OK";
        std::string contentType = "application/json";
        const std::string capturePrefix = "/captures/";
        if (captureRequest && !origin.empty() && !localOrigin) {
            status = "403 Forbidden";
            body = "{\"error\":\"Capture access is local\"}";
        } else if (method == "GET" && path == "/captures") {
            body = listCaptures();
        } else if (method == "GET" && path.rfind(capturePrefix, 0) == 0) {
            if (readCapture(path.substr(capturePrefix.size()), body)) {
                contentType = "application/octet-stream";
            } else {
                status = "404 Not Found";
                body = "{\"error\":\"Capture unavailable\"}";
            }
        } else {
            std::lock_guard<std::mutex> lock(snapshot_mutex);
            body = latest_snapshot;
        }

        std::string response =
            "HTTP/1.1 " + status + "\r\n"
            "Content-Type: " + contentType + "\r\n"
            + (captureRequest ? (localOrigin ? "Access-Control-Allow-Origin: " + origin + "\r\nVary: Origin\r\n" : "")
                              : "Access-Control-Allow-Origin: *\r\n")
            + "Content-Length: " + std::to_string(body.size()) + "\r\n"
            "\r\n" + body;

        size_t sent = 0;
        while (sent < response.size()) {
            const auto written = send(client_fd, response.data() + sent, response.size() - sent, MSG_NOSIGNAL);
            if (written <= 0) break;
            sent += static_cast<size_t>(written);
        }
        close(client_fd);
    }
}

void startHttpServer(int port) {
    std::thread(serverLoop, port).detach();
}
