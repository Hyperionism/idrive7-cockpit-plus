CXX ?= c++
CXXFLAGS = -std=c++14 -O2 -Wall -Wextra -Werror
BUILD = build
.PHONY: test
test: $(BUILD)/test_frame $(BUILD)/test_receiver
	$(BUILD)/test_frame
	$(BUILD)/test_receiver
$(BUILD):
	mkdir -p $@
$(BUILD)/test_frame: test/frame_test.cpp frame.h | $(BUILD)
	$(CXX) $(CXXFLAGS) -I. $< -o $@
$(BUILD)/test_receiver: test/receiver_test.cpp frame.h receiver.h test/fakes/video_producer.h test/fakes/cluster_render/client.h | $(BUILD)
	cp frame.h $(BUILD)/cockpit_side_camera_frame.h
	cp receiver.h $(BUILD)/cockpit_side_camera_receiver.h
	$(CXX) $(CXXFLAGS) -I$(BUILD) -Itest/fakes $< -o $@
