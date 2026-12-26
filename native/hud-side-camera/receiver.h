// SPDX-License-Identifier: GPL-3.0-or-later
// Cockpit+ integration of auramap-idrive's native AVB/VPP HUD side camera.
#ifndef COCKPIT_SIDE_CAMERA_RECEIVER_H
#define COCKPIT_SIDE_CAMERA_RECEIVER_H
#include <fstream>
#include <memory>
#include <poll.h>
#include "cluster_render/client.h"
#include "video_producer.h"
#include "cockpit_side_camera_frame.h"

namespace cockpit_cam {
class Receiver {
    const std::string state_path_, status_path_;
    cr::Client client_{"cockpit-side-camera"};
    cr::LayerOptions options_;
    std::unique_ptr<woc::VideoProducer> producer_;
    Frame transform_;
    std::vector<uint8_t> raw_, pixels_;
    uint32_t layer_ = 0;
    uint64_t session_ = 0, id_ = 0;
    int turn_ = 0;
    int64_t publish_ = 0, last_frame_ = 0, status_due_ = 0;
    bool visible_ = false, drawn_ = false;
    static constexpr uint32_t width_ = 280, height_ = 116;
    void status(int64_t now) {
        // Independent freshness check lets the app restore HUD content on a crash.
        if (now < status_due_) return;
        status_due_ = now + 100;
        std::ofstream out(status_path_, std::ios::trunc);
        out << "1 " << now + 300 << ' ' << (visible_ && drawn_ ? turn_ : 0) << ' ' << session_ << '\n';
    }
    void hide() {
        // Drop, rather than cache a visible layer across reconnects.
        if (layer_) client_.drop(layer_);
        layer_ = 0;
        visible_ = false;
        drawn_ = false;
    }
    void stop() {
        hide();
        producer_.reset();
        raw_.clear();
        transform_ = Frame();
        session_ = 0;
        turn_ = 0;
        last_frame_ = 0;
    }
public:
    explicit Receiver(const std::string &state_path = "/dev/shm/cockpit-side-camera-state",
                      const std::string &status_path = "/dev/shm/cockpit-side-camera-status")
        : state_path_(state_path), status_path_(status_path) {
        client_.on_layer = [this](uint32_t ref, const std::string &state, const std::string &) {
            if (ref == layer_) drawn_ = state == "shown";
        };
    }
    ~Receiver() { stop(); status_due_ = 0; status(0); }
    bool active() const { return bool(producer_); }
    void poll_fds(std::vector<pollfd> *fds) const {
        if (!producer_) return;
        fds->push_back(pollfd{producer_->ready_fd(), POLLIN, 0});
        fds->push_back(pollfd{client_.fd(), short(POLLIN | (client_.wants_write() ? POLLOUT : 0)), 0});
    }
    void tick(int64_t now) {
        std::ifstream in(state_path_);
        std::string line;
        std::getline(in, line);
        const Lease wanted = Lease::parse(line);
        if (!wanted.valid(now)) {
            stop();
            client_.poll(now); // flush drops, never resurrect a cached camera frame
            status(now);
            return;
        }
        if (session_ != wanted.session || turn_ != wanted.turn) {
            stop();
            session_ = wanted.session;
            turn_ = wanted.turn;
            publish_ = now + 350; // reject ICAM2 handoff/keyframe residue
            woc::VideoConfig config;
            config.avb_stream = "media_transport.avb_streaming.1";
            config.drm_device = "/dev/dri/renderD128";
            config.tex_width = width_ * 2;
            config.tex_height = height_;
            config.tex_level_bits = 0;
            config.picture_fps = 0; // no second software frame clock
            const uint32_t crop_h = std::min(480u, std::max(16u, (640u * height_ / width_) & ~1u));
            config.src_crop.seq_w = 1280;
            config.src_crop.seq_h = 480;
            config.src_crop.x = 0;
            config.src_crop.y = ((480 - crop_h) / 2) & ~1u;
            config.src_crop.w = 1280;
            config.src_crop.h = crop_h;
            producer_.reset(new woc::VideoProducer(config));
            producer_->set_pictures(true);
        }
        // A stalled/disconnected camera cannot retain a visible cached frame.
        if (!client_.connected() || (last_frame_ && now - last_frame_ > 400)) hide();
        client_.poll(now);
        producer_->retry_sources(now);
        uint64_t sequence = 0;
        bool same = false;
        const bool taken = producer_->take(&raw_, &sequence, &same);
        if (taken && producer_->last_frame_ms() >= publish_) last_frame_ = producer_->last_frame_ms();
        if (!taken || now < publish_ || !last_frame_ || now - last_frame_ > 400 ||
            !client_.connected() ||
            !transform_.render(raw_, width_, height_, turn_, wanted.danger != 0, now, &pixels_)) {
            status(now);
            return;
        }
        if (!layer_) {
            options_ = cr::LayerOptions();
            options_.target = "hud";
            options_.klass = "overlay";
            options_.z = 60;
            options_.x = 260;
            options_.y = 180;
            options_.w = width_;
            options_.h = height_;
            options_.visible = false;
            options_.yield = true; // stock popups/parking always retain priority
            options_.contend = false;
            cr::VideoOptions video;
            video.w = width_;
            video.h = height_;
            video.fps = 0;
            video.level_bits = 0;
            video.dirty_threshold = 2;
            video.stall_ms = 400;
            video.fresh_ms = 100;
            video.pan_blocks = false;
            layer_ = client_.video(options_, video);
        }
        if (layer_ && client_.frame(layer_, &pixels_, ++id_)) {
            options_.visible = true;
            client_.set(layer_, options_);
            visible_ = true;
        }
        status(now);
    }
};
} // namespace cockpit_cam
#endif
