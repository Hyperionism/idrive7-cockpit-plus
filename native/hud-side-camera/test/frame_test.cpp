// SPDX-License-Identifier: GPL-3.0-or-later
#include "frame.h"
#include <cassert>
#include <iostream>
using cockpit_cam::Frame;
using cockpit_cam::Lease;
int main() {
    const unsigned w = 32, h = 24, stride = w * 2;
    std::vector<uint8_t> source(stride * h * 3 / 2, 128), left, right, bright;
    for (unsigned y = 0; y < h; ++y) {
        std::memset(source.data() + y * stride, 40, w);
        std::memset(source.data() + y * stride + w, 180, w);
    }
    for (unsigned y = 0; y < h / 2; ++y) {
        uint8_t *uv = source.data() + stride * h + y * stride;
        std::memset(uv, 70, w / 2);
        std::memset(uv + w / 2, 90, w / 2);
        std::memset(uv + w, 150, w / 2);
        std::memset(uv + w + w / 2, 170, w / 2);
    }
    Frame a, b;
    assert(a.render(source, w, h, 1, false, 1000, &left));
    assert(b.render(source, w, h, 2, false, 1000, &right));
    const size_t center = (h / 2) * w + w / 2;
    assert(left.size() == w * h * 3 / 2 && right.size() == left.size());
    assert(left[center] > 40 && right[center] > left[center]);
    const size_t uv_center = w * h + (h / 4) * w + w / 4;
    assert(left[uv_center] == 70 && right[uv_center] == 90);
    assert(left[uv_center + w / 2] == 150 && right[uv_center + w / 2] == 170);
    assert(left[0] == 16 && left[w * h] == 128); // rounded black corners
    assert(a.render(source, w, h, 1, true, 880, &bright));
    assert(bright[w / 2] == 196 && bright[w * h + w / 4] == 52);
    assert(a.render(source, w, h, 1, true, 1100, &bright));
    assert(bright[w / 2] == 132 && bright[w * h + w / 4] == 72);
    assert(a.render(source, w, h, 1, false, 1133, &bright));
    assert(bright[w / 2] != 132 && bright[w * h + w / 4] == 70); // clear identical frame border
    assert(!a.render({}, w, h, 1, false, 0, &bright));
    assert(!a.render(source, w + 1, h, 1, false, 0, &bright));
    assert(!a.render(source, w, h, 3, false, 0, &bright));
    assert(!a.render(source, w, h, 1, false, 0, nullptr));
    // Monotonic tone curve, capped highlights, dark EMA lifts shadows further.
    unsigned previous = 0;
    for (unsigned level = 0; level < 256; ++level) {
        Frame f;
        std::fill(source.begin(), source.begin() + stride * h, uint8_t(level));
        assert(f.render(source, w, h, 1, false, 0, &bright));
        assert(bright[center] >= previous && bright[center] <= 242);
        previous = bright[center];
    }
    Frame dark;
    std::fill(source.begin(), source.begin() + stride * h, 40);
    dark.render(source, w, h, 1, false, 0, &left);
    for (int i = 0; i < 30; ++i) dark.render(source, w, h, 1, false, i, &bright);
    assert(bright[center] >= left[center]);
    assert(Lease::parse("1 1500 1 1 9").valid(1000));
    for (const char *bad : {"", "1 1500 1", "2 1500 1 0 9", "1 1500 3 0 9", "1 1500 1 2 9",
                            "1 1500 1 0 0", "1 1500 1 0 9 extra", "1 1500 1 0 -1"})
        assert(!Lease::parse(bad).valid(1000));
    assert(!Lease::parse("1 1000 1 0 9").valid(1000));
    assert(!Lease::parse("1 1601 1 0 9").valid(1000));
    std::cout << "frame: crop, planar chroma, gamma, BSM phases/clear, corners, bounds & lease passed\n";
}
