'use strict';
// Vendored, deterministic extraction; no build-time or runtime downloads.
const fs = require('fs');
const path = require('path');
function replace(text, before, after, name) {
    if (text.indexOf(before) === -1) throw new Error('side-camera: missing anchor: ' + name);
    return text.replace(before, after);
}
module.exports = function patch(wocDir) {
    const mainPath = path.join(wocDir, 'src/main.cpp');
    let main = fs.readFileSync(mainPath, 'utf8');
    if (main.indexOf('cockpit_cam::Receiver side_camera;') === -1) {
        main = replace(main, '#include "video_producer.h"',
            '#include "video_producer.h"\n#include "cockpit_side_camera_receiver.h"', 'include');
        main = replace(main, '    VideoProducer producer(vc);',
            '    VideoProducer producer(vc);\n    cockpit_cam::Receiver side_camera;', 'receiver');
        main = replace(main, '        const size_t feed_fds_from = feed.poll_fds(&p);',
            '        side_camera.tick(now_ms());\n        side_camera.poll_fds(&p);\n        const size_t feed_fds_from = feed.poll_fds(&p);', 'poll fds');
        main = replace(main, 'const int base_poll = (!active && feed.connected()) ? 1000 : 250;',
            'const int base_poll = side_camera.active() ? 16 : ((!active && feed.connected()) ? 1000 : 250);', 'active wake');
        fs.writeFileSync(mainPath, main);
    }
    for (const name of ['frame', 'receiver']) {
        fs.copyFileSync(path.join(__dirname, name + '.h'), path.join(wocDir, 'src/cockpit_side_camera_' + name + '.h'));
    }
    const avbPath = path.join(wocDir, 'src/avb_source.cpp');
    let avb = fs.readFileSync(avbPath, 'utf8');
    if (avb.indexOf('cockpit_receiver_id') === -1) {
        avb = replace(avb, '#include <cstdio>', '#include <cstdio>\n#include <atomic>', 'AVB include');
        avb = replace(avb, 'std::snprintf(name, sizeof name, "woc.avb.%d", (int)getpid());',
            'static std::atomic<unsigned> cockpit_receiver_id{0};\n    std::snprintf(name, sizeof name, "woc.avb.%d.%u", (int)getpid(), ++cockpit_receiver_id);', 'unique AVB name');
        fs.writeFileSync(avbPath, avb);
    }
};
