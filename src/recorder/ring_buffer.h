#pragma once
#include <atomic>
#include <cstdint>
#include <memory>

// one event stored in the ring buffer
// exactly 30 bytes — fixed size is critical for the binary file format
// fixed size means: position of event N = N * 30 bytes from file start
// no dynamic allocation, no pointers, pure value type
#pragma pack(push, 1)   // tell compiler: no padding between fields
struct NetworkEvent {
    double   timestamp;    // 8 bytes — when this event happened (seconds)
    uint8_t  event_type;   // 1 byte  — what kind of event (see EventType below)
    char     flow_key[13]; // 13 bytes — which flow this belongs to (truncated)
    double   metric;       // 8 bytes  — the value (RTT in ms, fairness score, etc)
};                         // total: 8+1+13+8 = 30 bytes exactly
#pragma pack(pop)

// event types — each maps to a different anomaly or measurement
enum EventType : uint8_t {
    EV_RTT          = 1,   // RTT measurement for a flow
    EV_FAIRNESS     = 2,   // Jain fairness index snapshot
    EV_BUFFERBLOAT  = 3,   // bufferbloat detected on a flow
    EV_HOG_DETECTED = 4,   // bandwidth hog identified
    EV_ANOMALY_START= 5,   // anomaly threshold crossed — trigger save
};

// how many events we keep in memory at once
// 200000 events × 30 bytes = 6MB RAM
constexpr uint64_t RING_BUFFER_SIZE = 200000;

static_assert(sizeof(NetworkEvent) == 30, "Recording format changed");
static_assert(sizeof(NetworkEvent) * RING_BUFFER_SIZE == 6000000);
static_assert(std::atomic<uint64_t>::is_always_lock_free);
static_assert(std::atomic<uint16_t>::is_always_lock_free);

// Single producer, single consumer. An overrun discards the oldest events.
class RingBuffer {
public:
    void write(const NetworkEvent& event);
    bool read(NetworkEvent& out);
    uint64_t available() const;
    uint64_t getLastN(NetworkEvent* dst, uint64_t n) const;
    uint64_t totalWritten() const;

private:
    // Atomic words keep an overlapping read/write data-race free, even if
    // the producer laps the reader. No padding or per-slot counters.
    static constexpr size_t WORDS = sizeof(NetworkEvent) / sizeof(uint16_t);
    struct Slot { std::atomic<uint16_t> words[WORDS]; };
    static_assert(sizeof(Slot) == sizeof(NetworkEvent));
    std::unique_ptr<Slot[]> slots{new Slot[RING_BUFFER_SIZE]};

    // Even = twice the published count. Odd = the next slot is being
    // overwritten and no longer belongs to the previous generation.
    std::atomic<uint64_t> sequence{0};
    std::atomic<uint64_t> read_head{0};

    static uint64_t oldest(uint64_t seq);
    void copyEvent(uint64_t index, NetworkEvent& out) const;
};
