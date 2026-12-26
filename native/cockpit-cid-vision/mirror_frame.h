// SPDX-License-Identifier: GPL-3.0-only
#ifndef COCKPIT_MIRROR_FRAME_H
#define COCKPIT_MIRROR_FRAME_H
#include <algorithm>
#include <cstdint>
#include <vector>
namespace cockpit_mirror {
constexpr unsigned width = 544, height = 204, header = 32;
inline void le32(std::vector<uint8_t> &b, unsigned off, uint32_t v) {
    for (unsigned i = 0; i < 4; ++i) b[off + i] = uint8_t(v >> (8 * i));
}
// Fit the complete current screen; BGRA32 or RGB24 input, straight RGBA output.
inline std::vector<uint8_t> frame(const std::vector<uint8_t> &raw, unsigned w, unsigned h,
                                  bool bgra, unsigned source, uint32_t token, uint32_t seq, uint64_t ts) {
    const unsigned bpp = bgra ? 4 : 3;
    if (!w || !h || w > 4096 || h > 2160 || raw.size() != size_t(w) * h * bpp ||
        source < 1 || source > 2 || !token) return {};
    std::vector<uint8_t> out(header + width * height * 4, 0);
    out[0] = 'H'; out[1] = 'M'; out[2] = 'S'; out[3] = '1';
    le32(out, 4, source); le32(out, 8, token); le32(out, 12, seq);
    le32(out, 16, uint32_t(ts)); le32(out, 20, uint32_t(ts >> 32));
    le32(out, 24, width); le32(out, 28, height);
    const double scale = std::min(double(width) / w, double(height) / h);
    const unsigned dw = std::max(1u, unsigned(w * scale)), dh = std::max(1u, unsigned(h * scale));
    const unsigned ox = (width - dw) / 2, oy = (height - dh) / 2;
    for (unsigned y = 0; y < height; ++y) for (unsigned x = 0; x < width; ++x) {
        const size_t d = header + (size_t(y) * width + x) * 4;
        out[d + 3] = 255;
        if (x < ox || x >= ox + dw || y < oy || y >= oy + dh) continue;
        const size_t s = (size_t((y - oy) * h / dh) * w + (x - ox) * w / dw) * bpp;
        out[d] = raw[s + (bgra ? 2 : 0)]; out[d + 1] = raw[s + 1];
        out[d + 2] = raw[s + (bgra ? 0 : 2)];
    }
    return out;
}
}
#endif
