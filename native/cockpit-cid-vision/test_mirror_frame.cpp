#include "mirror_frame.h"
#include <cassert>
#include <cstdio>
int main() {
    using cockpit_mirror::frame;
    std::vector<uint8_t> raw(8 * 3, 0);
    // 4x2 RGB screen: left red, right blue. Complete screen fits without crop.
    for (unsigned i = 0; i < 8; ++i) raw[i * 3 + (i % 4 < 2 ? 0 : 2)] = 255;
    auto rgb = frame(raw, 4, 2, false, 1, 123, 7, 0x123456789ULL);
    assert(rgb.size() == 32 + 544 * 204 * 4 && rgb[4] == 1 && rgb[8] == 123 && rgb[12] == 7);
    assert(rgb[16] == 0x89 && rgb[20] == 1);
    auto pixel = [&](unsigned x, unsigned y, unsigned c) { return rgb[32 + (y * 544 + x) * 4 + c]; };
    assert(pixel(0, 100, 0) == 0 && pixel(0, 100, 3) == 255); // aspect-fit side bars
    assert(pixel(100, 100, 0) == 255 && pixel(440, 100, 2) == 255);
    std::vector<uint8_t> bgra(1920 * 720 * 4, 0);
    for (size_t i = 0; i < bgra.size(); i += 4) { bgra[i] = 25; bgra[i + 1] = 50; bgra[i + 2] = 100; }
    auto b = frame(bgra, 1920, 720, true, 2, 9, 8, 1000);
    assert(b[32] == 100 && b[33] == 50 && b[34] == 25 && b[35] == 255 && b[4] == 2);
    assert(frame(raw, 4, 2, false, 0, 123, 7, 1).empty());
    assert(frame(raw, 4, 2, false, 1, 0, 7, 1).empty());
    assert(frame(raw, 4, 3, false, 1, 123, 7, 1).empty());
    std::puts("mirror frame: full screen, aspect ratio, RGB/BGRA, source/token/sequence and invalid bounds passed");
}
