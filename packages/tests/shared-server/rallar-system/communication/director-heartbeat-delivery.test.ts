import { expect, it } from 'vitest';

import { BrowserDirectorRelayTransport } from '@shared-web/browser/director/browser-director-relay-transport.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toDefaultALSupersedenceKey } from '@shared/al-contracts/normalize-al-qos-policy.ts';
import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { createDefaultTestSession } from '../../../shared-web/api-middleware-test-double.ts';
import { createEdgeOrderPage } from '../../../shared-web/messages/edge-order/edge-order-page-fixture.ts';
import { A, createCluster } from '../replica-link/replica-link-test-cluster.ts';
import { addFastMessageProcess, FAST_ROOM } from './fast-message-fixture.ts';
import { createRtcSignalingRoom } from './rtc-signaling-fixture.ts';

interface HeartbeatStream {
    readonly roomRef: GroupRef;
    readonly topicId: string;
    readonly typeId: string;
}

const STREAM: HeartbeatStream = { roomRef: FAST_ROOM, topicId: 'room.game.director', typeId: 'game.heartbeat' };

/** The message a director's page hands its socket for one heartbeat of each stream. */
async function sendHeartbeats(streams: readonly HeartbeatStream[]): Promise<readonly ALMessage[]> {
    const page = createEdgeOrderPage({ sessionId: 'sender' });
    const transport = new BrowserDirectorRelayTransport({
        messages: page.messages,
        readSession: () => ({ ...createDefaultTestSession(), sessionId: 'sender' }),
        isWebSocketDown: () => false
    });
    for (const { roomRef, topicId, typeId } of streams) {
        const sent = await transport.sendHeartbeat({
            topicId,
            typeId,
            payload: { sessionId: 'sender' },
            current: {
                roomRef,
                roomId: roomRef.groupId,
                role: 'director',
                state: 'fresh',
                isDirector: true,
                isFresh: true,
                active: true,
                freshness: 'fresh',
                nowEpochMs: 0,
                appointment: {
                    version: 1,
                    mode: 'appointed-spa',
                    sessionId: 'sender',
                    principalId: 'principal',
                    epoch: 1,
                    appointedAtEpochMs: 0,
                    heartbeatTtlMs: 5_000
                }
            }
        });
        expect(sent.status).toBe('sent');
    }
    return page.sent.ws;
}

it('passes a director heartbeat on to the other members at once and stores it nowhere', async () => {
    const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one', 'two']));
    const [one, two] = [await process.connect('one'), await process.connect('two')];
    const [heartbeat] = await sendHeartbeats([STREAM]);

    expect((await process.hand(heartbeat)).right).toEqual({ kind: 'admitted' });

    expect([one.sent, two.sent]).toEqual([[toALWireText(heartbeat)], [toALWireText(heartbeat)]]);
    expect(process.ingress.admission.data.size).toBe(0);
    expect(process.ingress.delivered).toEqual([]);
});

it('replaces a director heartbeat only by a newer one of the same room, topic and type', async () => {
    const heartbeats = await sendHeartbeats([
        STREAM,
        STREAM,
        { ...STREAM, roomRef: { ...FAST_ROOM, groupId: 'other-room' } },
        { ...STREAM, topicId: 'room.other.director' },
        { ...STREAM, typeId: 'other.heartbeat' }
    ]);

    const [first, second, ...others] = heartbeats.map(toDefaultALSupersedenceKey);
    expect(second).toBe(first);
    expect(new Set([first, ...others]).size).toBe(4);
    expect(heartbeats.every(({ qos }) => qos?.supersedence?.opts?.supersedenceKey === undefined)).toBe(true);
});
