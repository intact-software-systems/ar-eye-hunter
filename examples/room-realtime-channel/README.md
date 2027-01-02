# Room Realtime Channel

Use `room.realtime<T>(...)` for room-scoped, low-latency RTC data after
entering a room. The default send waits when no lane is ready and transport is
running. If one of two desired peers is ready, it sends immediately to that
peer and reports `partial`. Its receive
callback remains a lane listener, so a shared lane payload must carry and
validate the full room identity.

```ts
import { rallar } from '@shared-web/browser/rallar.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

type PlayerInput = {
    roomRef: GroupRef;
    seq: number;
    moveX: number;
    moveY: number;
    sprint: boolean;
};

const room = await rallar.rooms.enter('lobby');
const localPlayerId = 'player-1';
const inputLane = room.realtime<PlayerInput>({
    laneId: 'game-input',
    waitTimeoutMs: 500,
    maxAgeMs: 120,
    key: localPlayerId
});

inputLane.on((message) => {
    if (isSameGroupRef(message.data.roomRef, room.roomRef)) {
        console.info('player input', message.peerId, message.data);
    }
});

const sendResult = await inputLane.send({
    roomRef: room.roomRef,
    seq: 1,
    moveX: 0,
    moveY: 1,
    sprint: false
});

if (sendResult.status !== 'sent') {
    console.warn(
        'Realtime input delivery degraded',
        sendResult.status,
        sendResult.reason
    );
}
```

For an initial send that needs every current neighbor, observe readiness
before sending. On a connected client, `await inputLane.wait({ connect: false,
timeoutMs: 5_000 })` can resolve on timeout. Inspect the returned `rtc.state`,
require `open` and compare the ready set with the intended peers. Still check
the send result. A lane can close between the two calls. Retrying the same
payload to everyone can duplicate it for peers that already received it.

For a synchronized match, wait for the formation's `active` stage before
starting gameplay. During initial connection the planned layout can already
be dialing while the room channel still has no accepted targets. A successful
local write alone tells you nothing about the receiver's application state.
For short-lived data with known recipients, `sendRoomRealtimeWithWsTopUp`
from `@shared-web/browser/rallar-realtime.ts` can send a WS
copy to recipients whose RTC lane did not accept the payload. With
`wsReliability: 'fast'` and a topic named `room.fast.` the server stores no copy. A lane also
accepts what a dead link never delivers, so what a recipient must get goes with
`sendRoomRealtimeAndWs`, which sends over both carriers at once.

Use lower-level `rtc.waitForRoomLane(..., { expect })`, `readyPeerIds(...)`,
and `realtime.sendJson(...)` only when the caller intentionally owns peer
selection or low-level readiness diagnostics.
