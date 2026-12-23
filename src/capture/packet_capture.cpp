#include "packet_capture.h"
#include <pcap.h>
#include <netinet/ip.h>
#include <netinet/tcp.h>
#include <arpa/inet.h>
#include <cstring>
#include <iostream>

using Callback = void (*)(const PacketInfo&);

static void pcapHandler(u_char* userData, const pcap_pkthdr* header,
                        const u_char* packet) {
    constexpr size_t ethernet = 14;
    if (header->caplen < ethernet + sizeof(iphdr) ||
        packet[12] != 0x08 || packet[13] != 0x00) return;

    // Ethernet can leave IP and TCP headers unaligned. Only captured bytes
    // are readable, even when the original frame was much larger.
    iphdr ip{};
    std::memcpy(&ip, packet + ethernet, sizeof(ip));
    const size_t ipLength = ip.ihl * 4;
    const size_t total = ntohs(ip.tot_len);
    if (ip.version != 4 || ip.protocol != IPPROTO_TCP ||
        (ntohs(ip.frag_off) & (IP_MF | IP_OFFMASK)) ||
        ipLength < sizeof(ip) || total < ipLength + sizeof(tcphdr) ||
        header->len < ethernet + total ||
        header->caplen < ethernet + ipLength + sizeof(tcphdr)) return;

    tcphdr tcp{};
    std::memcpy(&tcp, packet + ethernet + ipLength, sizeof(tcp));
    const size_t tcpLength = tcp.doff * 4;
    if (tcpLength < sizeof(tcp) || ipLength + tcpLength > total ||
        header->caplen < ethernet + ipLength + tcpLength) return;

    PacketInfo info;
    info.protocol = "TCP";
    info.src_ip = inet_ntoa(in_addr{ip.saddr});
    info.dst_ip = inet_ntoa(in_addr{ip.daddr});
    info.src_port = ntohs(tcp.source);
    info.dst_port = ntohs(tcp.dest);
    info.seq_num = ntohl(tcp.seq);
    info.ack_num = ntohl(tcp.ack_seq);
    info.is_syn = tcp.syn;
    info.is_ack = tcp.ack;
    info.is_fin = tcp.fin;
    info.is_rst = tcp.rst;
    info.size_bytes = header->len;
    info.payload_bytes = total - ipLength - tcpLength;
    info.ttl = ip.ttl;
    info.timestamp = header->ts.tv_sec + header->ts.tv_usec / 1e6;
    (*reinterpret_cast<Callback*>(userData))(info);
}

static void capture(pcap_t* handle, Callback callback) {
    if (pcap_datalink(handle) != DLT_EN10MB) {
        std::cerr << "Prism requires an Ethernet capture.\n";
    } else if (pcap_loop(handle, 0, pcapHandler,
                         reinterpret_cast<u_char*>(&callback)) == PCAP_ERROR) {
        std::cerr << "Capture failed: " << pcap_geterr(handle) << "\n";
    }
    pcap_close(handle);
}

void startCapture(const std::string& filepath,
                  void (*callback)(const PacketInfo&))
{
    char errbuf[PCAP_ERRBUF_SIZE];
    pcap_t* handle = pcap_open_offline(filepath.c_str(), errbuf);
    if (!handle) {
        std::cerr << "Could not open file: " << errbuf << "\n";
        return;
    }
    capture(handle, callback);
    std::cout << "Capture complete.\n";
}

void startLiveCapture(const std::string& interface,
                      void (*callback)(const PacketInfo&))
{
    char errbuf[PCAP_ERRBUF_SIZE];

    pcap_t* handle = pcap_open_live(
        interface.c_str(),
        65535,
        1,
        1000,
        errbuf
    );

    if (!handle) {
        std::cerr << "Cannot open interface " << interface
                  << ": " << errbuf << "\n";
        std::cerr << "Try running with: sudo ./build/network_monitor "
                  << "--live " << interface << "\n";
        return;
    }

    std::cout << "Capturing live on " << interface << "...\n";
    capture(handle, callback);
}
