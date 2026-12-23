#include "ring_buffer.h"
#include <cstring>
#include <iostream>
#include <stdexcept>
#include <thread>
#include <vector>

static void require(bool ok) {
    if (!ok) throw std::runtime_error("Ring buffer invariant failed");
}

static NetworkEvent event(uint64_t i) {
    NetworkEvent e{double(i), EV_RTT, "test_flow", double(i) + 0.5};
    return e;
}

static void check(const NetworkEvent& actual, uint64_t i) {
    auto expected = event(i);
    require(std::memcmp(&actual, &expected, sizeof(expected)) == 0);
}

static void capacityAndWrap() {
    RingBuffer rb;
    NetworkEvent out{};
    require(!rb.read(out) && rb.available() == 0);
    for (uint64_t i = 0; i < RING_BUFFER_SIZE; ++i) rb.write(event(i));
    require(rb.available() == RING_BUFFER_SIZE);
    std::vector<NetworkEvent> snapshot(RING_BUFFER_SIZE);
    require(rb.getLastN(snapshot.data(), RING_BUFFER_SIZE + 1) == RING_BUFFER_SIZE);
    for (uint64_t i = 0; i < RING_BUFFER_SIZE; ++i) check(snapshot[i], i);

    for (uint64_t i = 0; i < 100; ++i) rb.write(event(RING_BUFFER_SIZE + i));
    require(rb.available() == RING_BUFFER_SIZE);
    require(rb.totalWritten() == RING_BUFFER_SIZE + 100);
    require(rb.getLastN(snapshot.data(), 150) == 150);
    for (uint64_t i = 0; i < 150; ++i) check(snapshot[i], RING_BUFFER_SIZE - 50 + i);
    for (uint64_t i = 100; i < RING_BUFFER_SIZE + 100; ++i) {
        require(rb.read(out));
        check(out, i);
    }
    require(!rb.read(out) && rb.available() == 0);
    std::cout << RING_BUFFER_SIZE << " events in "
              << RING_BUFFER_SIZE * sizeof(NetworkEvent) << " bytes, wrap verified\n";
}

static void concurrent(uint64_t count) {
    RingBuffer rb;
    std::atomic<bool> reading{false};
    std::thread writer([&] {
        rb.write(event(0));
        while (!reading.load()) std::this_thread::yield();
        for (uint64_t i = 1; i < count; ++i) rb.write(event(i));
    });

    uint64_t next = 0, consumed = 0;
    NetworkEvent out{};
    while (next < count) {
        if (!rb.read(out)) {
            std::this_thread::yield();
            continue;
        }
        const auto i = static_cast<uint64_t>(out.timestamp);
        require(i >= next && i < count);
        check(out, i);
        if (count <= RING_BUFFER_SIZE) require(i == next);
        ++consumed;
        next = i + 1;
        reading.store(true);
    }
    writer.join();
    require(rb.available() == 0 && rb.totalWritten() == count);
    std::cout << "Concurrent read/write: " << consumed << " of " << count
              << " events read in order\n";
}

int main() {
    capacityAndWrap();
    concurrent(10000);
    concurrent(3 * RING_BUFFER_SIZE);
}
