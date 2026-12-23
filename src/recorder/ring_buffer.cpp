#include "ring_buffer.h"
#include <algorithm>
#include <cstring>

uint64_t RingBuffer::oldest(uint64_t seq) {
    const auto reserved = seq / 2 + seq % 2;
    return reserved > RING_BUFFER_SIZE ? reserved - RING_BUFFER_SIZE : 0;
}

void RingBuffer::write(const NetworkEvent& event) {
    uint16_t data[WORDS];
    std::memcpy(data, &event, sizeof(event));
    const auto seq = sequence.load(std::memory_order_relaxed);
    auto& slot = slots[(seq / 2) % RING_BUFFER_SIZE];
    sequence.store(seq + 1, std::memory_order_relaxed);
    for (size_t i = 0; i < WORDS; ++i)
        slot.words[i].store(data[i], std::memory_order_release);
    sequence.store(seq + 2, std::memory_order_release);
}

void RingBuffer::copyEvent(uint64_t index, NetworkEvent& out) const {
    const auto& slot = slots[index % RING_BUFFER_SIZE];
    uint16_t data[WORDS];
    // Seeing any word of an overwrite also makes its reservation visible
    // to the sequence check following this copy.
    for (size_t i = 0; i < WORDS; ++i)
        data[i] = slot.words[i].load(std::memory_order_acquire);
    std::memcpy(&out, data, sizeof(out));
}

bool RingBuffer::read(NetworkEvent& out) {
    const auto cursor = read_head.load(std::memory_order_relaxed);
    for (;;) {
        const auto seq = sequence.load(std::memory_order_acquire);
        const auto index = std::max(cursor, oldest(seq));
        if (index >= seq / 2) return false;
        copyEvent(index, out);
        if (index < oldest(sequence.load(std::memory_order_acquire))) continue;
        read_head.store(index + 1, std::memory_order_release);
        return true;
    }
}

uint64_t RingBuffer::available() const {
    const auto cursor = read_head.load(std::memory_order_acquire);
    const auto seq = sequence.load(std::memory_order_acquire);
    return seq / 2 - std::max(cursor, oldest(seq));
}

uint64_t RingBuffer::getLastN(NetworkEvent* dst, uint64_t n) const {
    for (;;) {
        const auto seq = sequence.load(std::memory_order_acquire);
        const auto count = std::min(n, seq / 2 - oldest(seq));
        const auto start = seq / 2 - count;
        for (uint64_t i = 0; i < count; ++i) copyEvent(start + i, dst[i]);
        if (start >= oldest(sequence.load(std::memory_order_acquire))) return count;
    }
}

uint64_t RingBuffer::totalWritten() const {
    return sequence.load(std::memory_order_acquire) / 2;
}
