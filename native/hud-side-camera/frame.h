// SPDX-License-Identifier: GPL-3.0-or-later
// Extracted from daiyixiao/auramap-idrive (9bf9db3), map_feed.cpp.
// Original Copyright (C) 2026 Robert Nisipeanu; adaptations for Cockpit+.
#ifndef COCKPIT_SIDE_CAMERA_FRAME_H
#define COCKPIT_SIDE_CAMERA_FRAME_H
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <sstream>
#include <vector>
namespace cockpit_cam {
// A monotonic lease: expiry from process.hrtime / CLOCK_MONOTONIC, never wall time.
struct Lease {
    int64_t until = 0;
    int turn = 0, danger = 0;
    uint64_t session = 0;
    bool valid(int64_t now) const {
        return (turn == 1 || turn == 2) && session && session <= 9007199254740991ULL &&
               until > now && until - now <= 600;
    }
    static Lease parse(const std::string &text) {
        Lease out; int version = 0; std::string extra;
        std::istringstream in(text);
        if (!(in >> version >> out.until >> out.turn >> out.danger >> out.session) ||
            version != 1 || (out.danger != 0 && out.danger != 1) || (in >> extra)) return Lease();
        return out;
    }
};
class Frame {
    float cam_mean_y_ = 75.0f;
    int cam_lut_bucket_ = -1;
    uint8_t cam_y_lut_[256] = {};
    std::vector<uint8_t> cam_atlas_;
public:
    bool render(const std::vector<uint8_t> &input, uint32_t dw, uint32_t dh,
                int turn, bool bsm_danger, int64_t now_ms, std::vector<uint8_t> *output) {
        if (!output || dw < 16 || dh < 16 || dw > 800 || dh > 480 ||
            (dw & 1) || (dh & 1) || (turn != 1 && turn != 2) ||
            input.size() != size_t(dw) * 2 * dh * 3 / 2) return false;
        const uint32_t full_w = dw * 2, full_h = dh;
        const uint32_t half_x = turn == 2 ? dw : 0;
        const uint8_t *src = input.data();
        cam_atlas_.resize(size_t(dw) * dh * 3 / 2);
    /* Adaptive HUD optical brightness LUT: HUD projects light additively on
     * glass, so raw ICAM2 luma looks dim at dusk/night. Smoothly lift shadows
     * (gamma 0.68 daytime -> 0.46 night, floor +6 -> +18) while keeping
     * highlights below 242 to avoid headlight blowout. */
    float dark_t = (130.0f - cam_mean_y_) / 75.0f;
    if (dark_t < 0.0f) dark_t = 0.0f;
    if (dark_t > 1.0f) dark_t = 1.0f;
    const int lut_bucket = (int)(dark_t * 20.0f + 0.5f);
    if (lut_bucket != cam_lut_bucket_) {
        cam_lut_bucket_ = lut_bucket;
        const float bt = (float)lut_bucket / 20.0f;
        const float gamma = 0.68f - 0.22f * bt;
        const float floor_lift = 6.0f + 12.0f * bt;
        const float span = 226.0f - floor_lift;
        for (int i = 0; i < 256; i++) {
            float norm = ((float)i - 16.0f) / 219.0f;
            if (norm < 0.0f) norm = 0.0f;
            if (norm > 1.0f) norm = 1.0f;
            int out = (int)(16.0f + floor_lift + span * std::pow(norm, gamma) + 0.5f);
            if (out < 16) out = 16;
            if (out > 242) out = 242;
            cam_y_lut_[i] = (uint8_t)out;
        }
    }
    /* Fast 1:1 half-crop + LUT copy (zero CPU scaling; VPP already scaled to 2*dw x dh). */
    uint8_t *dy = cam_atlas_.data();
    uint64_t raw_y_sum = 0;
    for (uint32_t y = 0; y < dh; y++) {
        const uint8_t *srow = src + (size_t)y * full_w + half_x;
        uint8_t *drow = dy + (size_t)y * dw;
        for (uint32_t x = 0; x < dw; x++) {
            const uint8_t ry = srow[x];
            raw_y_sum += ry;
            drow[x] = cam_y_lut_[ry];
        }
    }
    const float frame_mean = (float)raw_y_sum / (float)((size_t)dw * dh);
    cam_mean_y_ = cam_mean_y_ * 0.85f + frame_mean * 0.15f;

    const size_t cy = (size_t)full_w * full_h;
    const uint32_t full_w2 = full_w / 2u;
    const uint32_t dw2 = dw / 2u, dh2 = dh / 2u;
    const uint32_t half_cx = half_x / 2u;
    /* VideoProducer atlas stores U (left full_w2) and V (right full_w2) on each chroma row of stride full_w. */
    const uint8_t *suv = src + cy;
    uint8_t *duv = cam_atlas_.data() + (size_t)dw * dh;
    for (uint32_t y = 0; y < dh2; y++) {
        const uint8_t *su_row = suv + (size_t)y * full_w + half_cx;
        const uint8_t *sv_row = su_row + full_w2;
        uint8_t *du_row = duv + (size_t)y * dw;
        uint8_t *dv_row = du_row + dw2;
        std::memcpy(du_row, su_row, dw2);
        std::memcpy(dv_row, sv_row, dw2);
    }
    /* 5AU BSM fusion: when turning into a side with an active blind-spot alert,
     * draw a vivid pulsing amber-red 4 px border directly around the live camera. */
    if (bsm_danger) {
        const bool hi = ((now_ms / 220) & 1) == 0;
        const uint8_t by = hi ? 196 : 132;
        const uint8_t bu = hi ? 52 : 72;
        const uint8_t bv = hi ? 218 : 196;
        const uint32_t bw = 4u;
        for (uint32_t y = 0; y < dh; y++) {
            uint8_t *drow = dy + (size_t)y * dw;
            if (y < bw || y + bw >= dh) {
                std::memset(drow, by, dw);
            } else {
                for (uint32_t x = 0; x < bw; x++) {
                    drow[x] = by;
                    drow[dw - 1u - x] = by;
                }
            }
        }
        const uint32_t cbw = 2u;
        for (uint32_t y = 0; y < dh2; y++) {
            uint8_t *du_row = duv + (size_t)y * dw;
            uint8_t *dv_row = du_row + dw2;
            if (y < cbw || y + cbw >= dh2) {
                std::memset(du_row, bu, dw2);
                std::memset(dv_row, bv, dw2);
            } else {
                for (uint32_t x = 0; x < cbw; x++) {
                    du_row[x] = bu; du_row[dw2 - 1u - x] = bu;
                    dv_row[x] = bv; dv_row[dw2 - 1u - x] = bv;
                }
            }
        }
    }
    /* Rounded corners matching the HUD map (transparent black Y=16, U=V=128). */
    const uint32_t cr = (dh / 12u > 6u ? dh / 12u : 6u);
    if (cr * 2u < dw && cr * 2u < dh) {
        const int32_t r2 = (int32_t)(cr * cr);
        for (uint32_t y = 0; y < cr; y++) {
            const int32_t dyc = (int32_t)cr - 1 - (int32_t)y;
            for (uint32_t x = 0; x < cr; x++) {
                const int32_t dxc = (int32_t)cr - 1 - (int32_t)x;
                if (dxc * dxc + dyc * dyc <= r2)
                    continue;
                const uint32_t xs[2] = {x, dw - 1u - x};
                const uint32_t ys[2] = {y, dh - 1u - y};
                for (int yi = 0; yi < 2; yi++) {
                    for (int xi = 0; xi < 2; xi++) {
                        dy[(size_t)ys[yi] * dw + xs[xi]] = 16;
                        uint8_t *du_row = duv + (size_t)(ys[yi] >> 1) * dw;
                        du_row[xs[xi] >> 1] = 128;
                        du_row[dw2 + (xs[xi] >> 1)] = 128;
                    }
                }
            }
        }
    }
        *output = cam_atlas_;
        return true;
    }
};
} // namespace cockpit_cam
#endif
