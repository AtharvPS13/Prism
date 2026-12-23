cmake_minimum_required(VERSION 3.10)
project(network_monitor)

set(CMAKE_CXX_STANDARD 17)

find_library(PCAP_LIB pcap REQUIRED)

add_executable(network_monitor
    src/main.cpp
    src/capture/packet_capture.cpp
    src/analyser/flow_tracker.cpp
    src/analyser/fairness.cpp
    src/analyser/classifier.cpp
    src/analyser/topology.cpp
    src/analyser/tcp_state.cpp
    src/emitter/json_emitter.cpp
    src/recorder/ring_buffer.cpp
    src/recorder/event_recorder.cpp
    src/recorder/replay_engine.cpp
)

add_executable(ring_buffer_test
    src/recorder/ring_buffer_test.cpp
    src/recorder/ring_buffer.cpp
)

target_include_directories(network_monitor PRIVATE src)
target_include_directories(ring_buffer_test PRIVATE src/recorder)
target_link_libraries(network_monitor ${PCAP_LIB} pthread)
target_link_libraries(ring_buffer_test pthread)

enable_testing()
add_test(NAME ring_buffer COMMAND ring_buffer_test)
set_tests_properties(ring_buffer PROPERTIES TIMEOUT 30)

add_executable(analysis_test
    tests/analysis_test.cpp
    src/analyser/flow_tracker.cpp
    src/analyser/tcp_state.cpp
)
target_include_directories(analysis_test PRIVATE src)
add_test(NAME tcp_analysis COMMAND analysis_test)
