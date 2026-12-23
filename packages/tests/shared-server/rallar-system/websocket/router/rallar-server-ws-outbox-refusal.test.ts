import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { NonRetryableException } from '@shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { expect, it, onTestFinished, vi } from 'vitest';

import {
    connectLiveRoomSession,
    createLiveRoomClusterFixture,
    readMessageCopies,
    settleLiveRoomCluster
} from './live-room-cluster-fixture.ts';
import { createLiveRoomSend, LIVE_ROOM_ORIGIN, LiveRoom } from './live-room.ts';

const RECEIVER = 'r1';

/** One instance's admitted send on a declared `outbox` topic: what its receiver was written and what the server printed. */
async function sendOnOutboxTopic(input: {
    readonly change: (message: ALMessage) => ALMessage;
    readonly databaseRefusal: string | undefined;
}) {
    const fixture = await createLiveRoomClusterFixture({
        room: new LiveRoom([LIVE_ROOM_ORIGIN, RECEIVER]),
        livePublication: false,
        volatileInbound: false
    });
    const { a } = fixture.instances;
    const message = input.change(
        createLiveRoomSend({ msgId: 'outbox-send', nowMs: fixture.clock.nowMs, lifetimeMs: 10_000, ack: 'none' })
    );
    a.router.defineTopic({ participation: 'members', topicId: message.route.topicId, fanout: 'outbox' });
    await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined);
    const receiver = await connectLiveRoomSession(a, RECEIVER, undefined);
    if (input.databaseRefusal !== undefined) {
        vi.spyOn(a.stores.outboundStores.admissionStore, 'commitBundle')
            .mockRejectedValue(new NonRetryableException(input.databaseRefusal));
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => void vi.restoreAllMocks());

    expect((await a.service.acceptIncomingMessage(message, LIVE_ROOM_ORIGIN)).right).toEqual({ kind: 'admitted' });
    await settleLiveRoomCluster(fixture);

    return { copies: readMessageCopies(receiver), warnings: warn.mock.calls.map(([line]) => line) };
}

/** Fills the envelope to `bytes` with quotes, which take one byte of the payload limit's and two of the envelope's. */
function toEnvelopeOf(message: ALMessage, bytes: number): ALMessage {
    const withText = (text: string) => ({ ...message, payload: { ...message.payload, resource: JSON.stringify(text) } });
    const missing = bytes - JSON.stringify(withText('')).length;
    return withText('"'.repeat(Math.floor(missing / 4)) + 'x'.repeat(missing % 4));
}

it('prints nothing for an admitted message its outbox topic takes', async () => {
    expect(await sendOnOutboxTopic({ change: (message) => message, databaseRefusal: undefined }))
        .toEqual({ copies: ['outbox-send'], warnings: [] });
});

it('names an admitted message the outbox cannot store, because the server\'s own fields pass the envelope limit', async () => {
    const sent = await sendOnOutboxTopic({
        change: (message) => toEnvelopeOf(message, AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes - 60),
        databaseRefusal: undefined
    });

    expect(sent).toEqual({
        copies: [],
        warnings: [
            'The WS outbox did not take message outbox-send on topic room.notification: AL envelope exceeds the byte limit'
        ]
    });
});

it('names an admitted message whose outbox row the database refuses for good', async () => {
    expect(await sendOnOutboxTopic({ change: (message) => message, databaseRefusal: 'row refused' })).toEqual({
        copies: [],
        warnings: ['The WS outbox did not take message outbox-send on topic room.notification: row refused']
    });
});
