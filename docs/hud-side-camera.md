# Experimental HUD side camera and BSM

This ports the side-camera feature from [auramap-idrive](https://github.com/daiyixiao/auramap-idrive/tree/9bf9db3e7a833444f50a39ccfbcd0f785f509ba4),
without replacing Cockpit+'s map stack or changing its upstream pin. It is
**on by default** for fresh installs and existing settings without this key.
It can be disabled with **HUD side camera + BSM (experimental)** in the
graphical or classic HUD menu; an explicitly saved off setting is retained.
Install a build of this PR, including the rebuilt `waze-on-cluster` companion. An older companion with the same
version number does not contain this feature: enabling the setting alone
cannot retrofit the native receiver.

## Behavior and hardware assumptions

- Logical left/right turn signals request ICAM2 `DR_ACTIVE`, `MODE_MOSAIK`,
  perspective 3/4. Off and hazard signals hide the feed. Missing or stale
  turn/camera state also hides it; the feature never assumes that an old
  signal remains valid indefinitely.
- The native receiver joins `media_transport.avb_streaming.1` through the
  head unit's IAS AVB bridge. Intel MSDK / VAAPI VPP center-crops the expected
  1280×480 ICAM2 dual mosaic and scales it to 560×116. A 280×116 left/right
  half is placed centrally on the 800×480 HUD at (260,180).
- Source geometry assumes left camera in the left 640 pixels, right in the
  right 640 pixels. Camera/HUD variants with different layouts need hardware
  verification and potentially a separate configuration; this is not a
  universal retrofit for cars without ICAM2 hardware.
- Frame processing preserves the source's planar chroma atlas, adaptive
  gamma LUT (shadow lift, capped highlights), rounded corners, and alternating
  amber BSM border. Direct LCA/assisted-driving mirror warnings drive the
  border, matching only the selected side. Unknown/expired BSM is treated as
  unavailable, **not proof that the blind spot is clear**. SichtAbsicht object
  inference from the source is not included in this port.
- No camera service, software repository, runtime download or JS dependency
  is added. The existing firmware IAS/Intel libraries and native companions
  are still required. Software does not create absent camera or radar hardware.
- The decoder and video layer have no extra software FPS cap; only a fresh
  decoded frame triggers publishing. This aims to follow the camera's source
  rate. The original project's reported 30.1 fps and CPU measurements were
  **not measured for this port**.

## Integration and ownership

`native/fullview-patch.js` copies the extracted headers into the pinned
upstream tree during the existing release build and injects a separate HUD
receiver into `waze-on-cluster`. Each AVB receiver gets a unique name, so
camera and CarPlay reception can coexist in one process. Map upload, masks,
hosted layers and their pinned versions remain intact.

The app uses its existing kit SOME/IP API and optional manifest permissions.
Camera control is serialized, uses `CLIENT_INDIRECT`, waits for successful
attach/changeState and observed matching currentState, and never sets OEM
parking/reverse/360 views to standby. A takeover blocks restarting until the
turn signal returns to off. A late attach after disable/shutdown is detached.
Unrecognized states or numeric-only mosaic mode enums fail closed instead of
guessing undocumented enum values.

The app atomically writes `/dev/shm/cockpit-side-camera-state`:
`1 <monotonic-expiry-ms> <turn:0|1|2> <risk:0|1> <session>`.
The lease lasts 500 ms and is renewed by the controller every 150 ms only
while enabled, awake, current signals are fresh and the owned camera state
matches. Signal/currentState freshness is 1200 ms. Light and LCA are
event-only: no nonexistent getters are requested. Sparse-notification
firmware may therefore hide the camera; verify notification cadence on-car.

The native receiver discards the first 350 ms of each session, stops on lease
expiry and drops stalled video after 400 ms. It never retains a visible layer
over disconnect, side switch or expired session. Renderer `shown` events,
not merely queued frames, gate the 300 ms native status lease. The app hides
its conflicting HUD turn/junction content only while a matching fresh native
status confirms the camera is drawn; road name, vitals and lanes retain their
existing behavior. OEM popups retain priority (`yield=true`, `contend=false`).
Disabling the app, selecting cluster-only, demo mode, sleep/lock, HUD Sport
pause and stock HUD popups all invalidate the camera lease.

## Verification

Host checks:

```sh
python3 vendor/cauliflowermossgrape-idrive7-apps/kit/tools/build.py --app-root . --stub-sdk id7_cockpit_plus
REQUIRE_DIST=1 npm test
```

On macOS, run tests with `TMPDIR=/private/tmp` so the existing companion's
anti-symlink staging checks see a canonical temporary path. App and companion
builds share `dist/`; run their build/test commands sequentially.

The new C++ tests validate mosaic orientation/planar chroma, LUT monotonicity,
highlight caps, dark adaptation, warning pulse/clear on identical frames,
corners, lease validation, handoff discard, frame stalls, session changes and
disconnects. Fake receiver/renderer APIs exercise lifecycle only: they do
not decode real AVB, drive Intel hardware or measure performance. JS tests
exercise turn/hazard decoding, BSM freshness, late attach/changeState races,
OEM takeover, disable, shutdown and native status gating. Existing app and
companion regressions are also required. CI additionally applies the patch
to the exact pinned upstream tree and checks C++ API compatibility.

Not validated on the author's host: linked Linux firmware binaries, actual
AVB/ICAM2 state/enum/stream compatibility, HUD optical placement, live BSM,
30 fps throughput, CPU usage, and coexistence with real BMW safety popups.
Before enabling on a road vehicle, a maintainer should review and verify
these on a stationary test unit; then record left/off/right/hazard, reverse
and 360 takeover, no-signal/stalled-video, app restart and sleep/wake cases.
Real HUD screenshots and recordings remain pending hardware access.

Attribution and exact extraction sources: [NOTICE](../native/hud-side-camera/NOTICE).
