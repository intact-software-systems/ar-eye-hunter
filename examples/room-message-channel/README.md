# Room Message Channel

After entering a room, use `room.message<T>(...)` for a typed notification.
The room scopes sends. Receive callbacks listen by topic and type, so check
`message.raw.targets` against the full room reference on both carriers.

## Delivery and fallback

`send(...)` returns a handle with a stable `msgId` before admission resolves.
The example waits for the first admission verdict. An admitted notification
can still be waiting for transport or receipts. To verify that another app
handled the notification, match the sender's `msgId` to `message.raw.id.msgId`
in that app's callback. `message.transport` identifies the receiving carrier.

The default `rtc-with-ws-fallback` strategy starts this room notification on RTC.
A partially connected room alone does not trigger a WS copy for each late peer.

- **At admission**, the other carrier can take over for `no-route`, `circuit-open`,
  or `rate-limited` routing results and `unsupported` or `congested` refusals.
- **After RTC admission**, WS can take over after three consecutive `not-ready`
  attempts for the message. A sent attempt or acknowledgement resets the count.
  Exhausting the receipt or `not-yet-in-sync` retry budget also triggers handover.
  The reverse strategy, `ws-then-rtc`, switches carriers only at admission.

Fallback preserves the message ID, scoped room and original deadline. The
notification defaults to 30 seconds. Set `ttlMs` to change it. Once the
deadline passes, neither carrier can admit another attempt. The receiving
session uses shared duplicate detection across RTC and WS. Keep the listeners
active until the app leaves the room.

```ts
import { rallar, type RallarMessage } from '@shared-web/browser/rallar.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import {
    AL_DELIVERY_ADMITTED_STATES,
    isALDeliveryAdmitted
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

interface ReadyMessage {
    readonly ready: boolean;
    readonly changedAtEpochMs: number;
}

const room = await rallar.rooms.enter('lobby');
const readyChannel = room.message<ReadyMessage>('ready');

function receiveReady(payload: ReadyMessage, message: RallarMessage<ReadyMessage>): void {
    const targets = message.raw.targets;
    if (targets?.mode !== 'multicast' && !(targets?.mode === 'broadcast' && targets.scope === 'room')) {
        return;
    }
    const target = readALTargetGroupRef(message.raw);
    if (target && isSameGroupRef(target, room.roomRef)) {
        console.info('ready', message.senderId, message.raw.id.msgId, message.transport, payload.ready);
    }
}

const unsubscribeRtc = readyChannel.onRtc(receiveReady);
const unsubscribeWs = readyChannel.onWs(receiveReady);

const sendHandle = await readyChannel.send({ ready: true, changedAtEpochMs: Date.now() });
const sendOutcome = await sendHandle.wait({ until: AL_DELIVERY_ADMITTED_STATES, timeoutMs: 5_000 });
if (sendOutcome.status !== 'settled') {
    console.warn('Admission wait ended', sendHandle.msgId, sendOutcome.status);
} else if (!isALDeliveryAdmitted(sendOutcome.lifecycle)) {
    console.warn('Admission failed', sendHandle.msgId, sendOutcome.lifecycle.state);
} else {
    console.info('Admitted', sendHandle.msgId, sendOutcome.lifecycle.state);
}

// Call from the app's leave-room action.
async function leaveLobby(): Promise<void> {
    unsubscribeRtc();
    unsubscribeWs();
    await room.leave();
}
```

`room.message('ready')` derives `topicId: 'room.ready'` and
`typeId: 'room.ready.v1'`. Use `sendRtc(...)` or `sendWs(...)` to force a
single carrier. Use `messages.channel<T>(...)` for non-room or custom targeting.
