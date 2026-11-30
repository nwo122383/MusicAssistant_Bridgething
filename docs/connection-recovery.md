# Connection Recovery

The Car Thing controller and the Android phone player have separate connections.
Recovering control must not restart working audio, change the selected speaker,
create a new phone identity, or replay the last playback command.

These behaviors are available in the 0.1.8-beta.2 ZIP and optional 0.2.0-beta.2
APK, downloaded manually from GitHub. No beta signup or enrollment is required.
The normal store catalog remains on stable 0.1.7.

## Controller Behavior

- Concurrent player/queue refreshes share one in-flight snapshot per connection.
- A failed snapshot does not immediately disconnect a working session.
- HA mode uses WebSocket ping/pong health checks; other MA paths probe the server.
- Two consecutive failed probes reset a silent socket; confirmed closure starts
  recovery immediately. Checks do not overlap.
- Health requires a real response, not just cached song information.
- Old replies and timeouts cannot update a replacement connection.
- Phone-backed modes wait when BridgeThing reports no gateway, then retry when
  it returns. Direct LAN mode is unaffected.
- Gateway polling can detect recovery after a missed event. It does not reset
  Bluetooth or interfere with an active pairing/connection negotiation.
- Settings echoes and inactive connection fields do not reset a working session.
- HA ingress-session renewals are shared; failures can retry on a later request.
- An unavailable selected phone never redirects playback to a home speaker.
- Verified HA phone-player startup can load the selected phone and its queue
  before loading the wider home-speaker list.

The beta-2 controller also retries one explicit companion transport
failure for `players/all`, `players/get`, `player_queues/all`, `player_queues/get`
and `player_queues/items`, after a 500ms backoff. A changed connection cancels
that retry. Explicit server errors, invalid responses and all playback, volume,
grouping and other write commands are not replayed. This avoids making one
transient status-read failure immediately look like a lost phone; repeated
failures still surface. This change is included in the beta-2 ZIP.

An HA ping proves HA control connectivity, not every MA provider or audio player.
Ingress and actual player availability are checked separately.

The beta-2 controller gives a phone-backed WebSocket open up to 25 seconds
instead of cancelling at 12 seconds. Overall HA initialization remains bounded
at 45 seconds and native MA-through-BridgeThing at 30 seconds; direct LAN and
WebRTC retain their existing limits. Successful opens complete immediately,
not after those deadlines. Cancellation and late-result cleanup still apply.
These client budgets do not override BridgeThing's own transport timeouts or
prove consistent startup speed on a cellular connection.

## Native Phone Audio Lifetime

A foreground media service owns Sendspin independently of the phone activity.
Actual playback retains a partial CPU wake lock, including buffered playing
audio while disconnected. Initial connection, buffering, and network recovery
get a continuous 60-second wake window; retries cannot extend it indefinitely.
Idle, failure, explicit shutdown, and recovery expiry release CPU protection.

Car Thing presence is not the phone's audio-output route. A brief presence loss
must not stop active music. Once audio becomes idle, an absent Car Thing uses a
15-second departure grace; returning presence cancels it. Stalled buffering or
recovery can defer idle shutdown only within its bounded window.

Playing, buffering, reconnecting, and readiness come from structured engine
state, not status-message text. Nonplaying reconnects advertise buffering rather
than paused. A failed departure-notification delivery does not force-stop an
existing audio service. Calls and audio-output interruptions still follow the
engine's audio-focus handling.

## Artwork Over The Phone

HA artwork uses the phone network and a cached browser blob. The controller
prefers HA's signed local media-player picture route and authenticated MA ingress
rather than requiring the Car Thing to reach a remote CDN itself.

For SiriusXM, the exact host `pri.art.prod.streaming.siriusxm.com` may be mapped
to `https://albumart.siriusxm.com`, preserving its artwork path/query. This route
sends no HA authorization or ingress cookie to the external host. Redirects and
nonstandard hosts/ports are rejected; certificate verification is not disabled.

A provider may supply only a station logo. The controller cannot invent a song's
album cover when no song artwork is present, and should not substitute an old
track's cover.

## Local Diagnostics

The bounded session-local controller trace at `carthing-ma-startup-v1` records
named phases, attempt numbers, and elapsed milliseconds. It does not record
server URLs, credentials, passwords, or player IDs.

The helper logs playback/recovery flags and wake-lock transitions. Treat all
device exports and general Android logs as sensitive before sharing. Raw device
captures and the detailed Bluetooth investigation remain local, not in GitHub
or the beta downloads.

## Validation And Limits

The native implementation passed 26 helper tests and 302 pinned Sendspin tests.
Android lint completed with zero errors and 15 warnings. A seven-minute
screen-off cellular test using Android's simulated battery state retained the
foreground receiver, CPU protection, advancing audio frames, selected phone, and
controller connection in every sample. The underrun counter increased near the
end, so this is not a completely dropout-free audio claim or a physical driving
test.

A controlled presence-loss check kept active audio running beyond the previous
shutdown threshold. After an intentional pause, idle shutdown and simulated
return reused the original speaker identity and released idle CPU protection.
This is not a Bluetooth cold-start benchmark.

Stock BridgeThing paging/retry delays remain unresolved. The beta does not
guarantee sub-minute startup, uninterrupted cellular handoffs, or all car-stereo
Bluetooth routes. The intermittent Nothing playing report was not reproduced
during the seven-minute check; it is not claimed fixed by this helper change.

Before stable release, repeat real power-on, out-of-range return, longer
screen-off driving, cellular handoffs, and car-audio routing. Confirm the same
phone remains selected and no home speaker receives unintended playback.

## Receiver Backpressure (Beta 2)

These changes are in the 0.2.0-beta.2 helper (version code 5). Updates retain
the existing signing identity and app data.
The native HA audio adapter now waits for space in its bounded 64-message
handoff instead of disconnecting immediately when a startup burst fills it.
The socket reader applies backpressure without blocking the Android UI thread,
increasing the player's configured audio buffer, or dropping audio/control
messages. A continuously blocked handoff fails after 10 seconds so a genuinely
stalled receiver can reconnect. Message-size limits remain unchanged; stopping
the receiver cancels the handoff and releases a waiting socket reader.

Five regression tests cover burst backpressure and ordering, bounded timeout,
shutdown, oversized messages, and mixed audio/control delivery.

## Idle-Receiver Recovery (Beta 2)

A receiver idle for at least 20 seconds checks the exact phone player's MA
state. Two positive playing responses at least five seconds apart can reconnect
only the native audio transport. The check does not issue a play command, replay
a library item, change speakers, or discard identity/credentials. A paused,
missing, unavailable or different player is not evidence to restart.

Buffering, active playback, an interruption hold, call/communication mode, or
other active media suppress the check. Any intervening receiver activity clears
the pending confirmation; a stale server reply cannot restart a replacement
stream. Failed requests back off rather than count as confirmation. Restarts
are separated by at least one minute and limited to two per five-minute window.
Six policy tests cover timing, negative/failed responses, interruption resets,
and rate limits. These guards are not a proven fix for all silent-audio cases,
and deliberately do not override an audio-focus or disconnected-output hold.

The helper now checks its actual Android companion-device association before
displaying automatic startup as enabled. A saved preference alone is not enough.
If it shows **Authorization required**, select the intended Car Thing, press
**Enable automatic startup**, and approve Android's association prompt. The
BridgeThing app and the phone-player helper have separate associations.

On Android API 36 and later, the helper uses the detailed presence-event API
instead of also handling legacy callbacks. Earlier Android versions retain
their supported callback path. Duplicate combined Bluetooth/BLE states do not
repeatedly start the receiver or reset its departure grace period.

The helper build and all 39 helper unit tests pass. Real cold-start,
cellular, and silent-playback recovery validation remains separate from these
unit tests; none of this fixes BridgeThing's underlying Bluetooth transport.
