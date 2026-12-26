#pragma once
#include <cstdint>
#include <functional>
#include <string>
#include <vector>
namespace cr {
struct LayerOptions {
    std::string target, klass;
    int z = 0, x = 0, y = 0;
    unsigned w = 0, h = 0;
    bool visible = true, yield = true, contend = false;
};
struct VideoOptions {
    unsigned w = 0, h = 0, fps = 30, level_bits = 2, dirty_threshold = 8, stall_ms = 6000, fresh_ms = 0;
    bool pan_blocks = true;
};
struct Client {
    std::function<void(uint32_t, const std::string &, const std::string &)> on_layer;
    static bool connected_, shown_;
    static unsigned frames_, drops_;
    static std::vector<uint8_t> last_;
    explicit Client(const std::string &) {}
    bool connected() const { return connected_; }
    bool wants_write() const { return false; }
    int fd() const { return -1; }
    void poll(int64_t) {}
    void drop(uint32_t) { drops_++; shown_ = false; }
    uint32_t video(const LayerOptions &options, const VideoOptions &video) {
        if (options.target != "hud" || !options.yield || options.contend || video.fps != 0 || video.stall_ms != 400) return 0;
        return 1;
    }
    bool frame(uint32_t, std::vector<uint8_t> *bytes, uint64_t) { last_ = *bytes; frames_++; return true; }
    void set(uint32_t ref, const LayerOptions &options) {
        shown_ = options.visible;
        if (on_layer) on_layer(ref, shown_ ? "shown" : "hidden", "");
    }
};
}
