#pragma once
#include <cstdint>
#include <string>
#include <vector>
namespace woc {
struct Crop { unsigned seq_w = 0, seq_h = 0, x = 0, y = 0, w = 0, h = 0; };
struct VideoConfig {
    std::string avb_stream, drm_device;
    unsigned tex_width = 0, tex_height = 0, tex_level_bits = 0, picture_fps = 0;
    Crop src_crop;
};
struct VideoProducer {
    static unsigned alive_, made_;
    static bool available_, same_;
    static int64_t timestamp_;
    static VideoConfig config_;
    explicit VideoProducer(const VideoConfig &config) { config_ = config; alive_++; made_++; }
    ~VideoProducer() { alive_--; }
    void set_pictures(bool) {}
    int ready_fd() const { return -1; }
    void retry_sources(int64_t) {}
    int64_t last_frame_ms() const { return timestamp_; }
    bool take(std::vector<uint8_t> *out, uint64_t *, bool *same) {
        if (!available_) return false;
        *same = same_;
        if (!same_) out->assign(config_.tex_width * config_.tex_height * 3 / 2, 60);
        return true;
    }
};
}
