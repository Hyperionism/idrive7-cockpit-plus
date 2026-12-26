// SPDX-License-Identifier: GPL-3.0-or-later
#include "cockpit_side_camera_receiver.h"
#include <cassert>
#include <cstdio>
#include <iostream>
#include <unistd.h>
bool cr::Client::connected_ = true, cr::Client::shown_ = false;
unsigned cr::Client::frames_ = 0, cr::Client::drops_ = 0;
std::vector<uint8_t> cr::Client::last_;
unsigned woc::VideoProducer::alive_ = 0, woc::VideoProducer::made_ = 0;
bool woc::VideoProducer::available_ = true, woc::VideoProducer::same_ = false;
int64_t woc::VideoProducer::timestamp_ = 0;
woc::VideoConfig woc::VideoProducer::config_;
int main() {
    const std::string state = "/tmp/cockpit-camera-test-" + std::to_string(getpid());
    const std::string status = state + "-status";
    auto lease = [&](int64_t now, int turn, int risk, unsigned session) {
        std::ofstream out(state); out << "1 " << now + 500 << ' ' << turn << ' ' << risk << ' ' << session;
    };
    {
        cockpit_cam::Receiver receiver(state, status);
        receiver.tick(1000); assert(!receiver.active());
        lease(1000, 1, 0, 1); woc::VideoProducer::timestamp_ = 1000;
        receiver.tick(1000); assert(receiver.active() && !cr::Client::shown_);
        assert(woc::VideoProducer::config_.tex_width == 560 && woc::VideoProducer::config_.tex_height == 116);
        assert(woc::VideoProducer::config_.src_crop.w == 1280 && woc::VideoProducer::config_.picture_fps == 0);
        lease(1350, 1, 0, 1); woc::VideoProducer::timestamp_ = 1350;
        receiver.tick(1350); assert(cr::Client::shown_ && cr::Client::frames_ == 1);
        lease(1380, 1, 1, 1); woc::VideoProducer::timestamp_ = 1380;
        woc::VideoProducer::same_ = true; receiver.tick(1380);
        assert(cr::Client::last_[140] == 196); // BSM changes on identical camera frame
        lease(1410, 1, 0, 1); woc::VideoProducer::timestamp_ = 1410;
        receiver.tick(1410); assert(cr::Client::last_[140] != 196);
        woc::VideoProducer::available_ = false;
        lease(1850, 1, 0, 1); receiver.tick(1850); assert(!cr::Client::shown_); // stall
        lease(1880, 2, 0, 2); receiver.tick(1880);
        assert(!cr::Client::shown_ && woc::VideoProducer::made_ == 2);
        woc::VideoProducer::available_ = true; woc::VideoProducer::same_ = true;
        woc::VideoProducer::timestamp_ = 2250;
        lease(2250, 2, 0, 2); receiver.tick(2250); assert(!cr::Client::shown_); // cannot reuse old half
        woc::VideoProducer::same_ = false;
        receiver.tick(2260); assert(cr::Client::shown_);
        cr::Client::connected_ = false;
        lease(2300, 2, 0, 2); receiver.tick(2300); assert(!cr::Client::shown_);
        receiver.tick(2801); assert(!receiver.active() && !cr::Client::shown_); // crash/lease expiry
        assert(woc::VideoProducer::alive_ == 0);
        cr::Client::connected_ = true;
        receiver.tick(2900); assert(!cr::Client::shown_); // no cached frame after reconnect
    }
    std::remove(state.c_str()); std::remove(status.c_str());
    std::cout << "receiver: VPP configuration, handoff, identical-frame BSM, stall, side switch, expiry & reconnect passed\n";
}
