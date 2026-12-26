// Exercise the real native control parser and its monotonic lease.
#define main vision_daemon_main
#include "main.cpp"
#undef main
#include <cassert>
int main() {
    char tmp[] = "/tmp/cockpit-mirror-control-XXXXXX";
    const char *dir = ::mkdtemp(tmp); assert(dir);
    const std::string file = std::string(dir) + "/control.json";
    auto request = [&](const char *json) { assert(writeAtomic(file, json, std::strlen(json))); };
    ControlTracker tracker;
    request("{\"active\":false,\"mirrorSource\":1,\"mirrorToken\":42,\"ts\":100}");
    auto c = readControl(dir, 1000, &tracker);
    assert(!c.active && c.mirrorSource == 1 && c.mirrorToken == 42);
    assert(readControl(dir, 17000, &tracker).mirrorSource == 0);
    request("{\"active\":false,\"mirrorSource\":2,\"mirrorToken\":43,\"ts\":200}");
    c = readControl(dir, 18000, &tracker); assert(c.mirrorSource == 2 && c.mirrorToken == 43);
    request("{\"mirrorSource\":99,\"mirrorToken\":43}");
    assert(readControl(dir, 18100, &tracker).mirrorSource == 0);
    request("{\"mirrorSource\":1,\"mirrorToken\":0}");
    assert(readControl(dir, 18200, &tracker).mirrorSource == 0);
    request("{\"mirrorSource\":0,\"mirrorToken\":44}");
    assert(readControl(dir, 18300, &tracker).mirrorSource == 0);
    ::unlink(file.c_str()); assert(readControl(dir, 18400, &tracker).mirrorSource == 0);
    ::rmdir(dir);
    std::puts("native mirror control: no-route selection, source switch, monotonic expiry, invalid source/token and disable passed");
}
