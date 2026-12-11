import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';

import { runOutboundWorkTask } from '../alm/outbound-runtime-test-fixture.ts';
import { countCopies } from './ws-queue-box-server-receipt-fixture.ts';
import {
    createWsLegOrigin,
    createWsLegServer,
    WS_LEG_ORIGIN,
    WS_LEG_ROOM,
    type WsLegOrigin
} from './ws-queue-box-server-ws-leg-fixture.ts';

describe('a browser origin\'s WS-leg latest-wins send superseded before the socket took it', () => {
    it('lets the WS server deliver the replacement to a member: the superseded send is not awaited', async () => {
        const server = await createWsLegServer();
        server.instance.engine.start();
        const refused = new Set<string>();
        const origin = createWsLegOrigin(server, (msgId) => refused.has(msgId) ? 'not-ready' : 'delivered');
        await sendAndRun(origin, createPoseFrame(1));
        await expect.poll(() => countCopies(server.peer, 'pose-1')).toBe(1);

        refused.add('pose-2');
        await sendAndRun(origin, createPoseFrame(2));
        await sendAndRun(origin, createPoseFrame(3));

        expect(server.accepted.map((copy) => copy.id.msgId)).toEqual(['pose-1', 'pose-3']);
        // Past the first gap renewal (1 s, stretched at most 1.5 times): a hold that asked the origin would have asked.
        await expect.poll(() => countCopies(server.peer, 'pose-3'), { timeout: 2_000 }).toBe(1);
        expect(countCopies(server.peer, 'pose-2')).toBe(0);
    });
});

async function sendAndRun(origin: WsLegOrigin, message: ALMessage): Promise<void> {
    const admitted = await origin.runtime.enqueueIfAbsent(message);
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    await runOutboundWorkTask(origin.runtime);
}

/** Sequence `seq` of the origin's latest-wins pose track in the room: every frame replaces the one before it. */
function createPoseFrame(seq: number): ALMessage {
    const message = newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: WS_LEG_ORIGIN,
            route: newALRoute('room.pose', WS_LEG_ROOM.groupId, 'pose'),
            scope: 'room',
            typeId: 'pose.frame.v1',
            resource: { seq },
            options: {
                groupRef: WS_LEG_ROOM,
                ttlMs: 30_000,
                ack: 'none',
                ordering: { orderingKey: 'pose' },
                qos: { supersedence: { algo: 'latest-wins' } }
            }
        }
    );
    return { ...message, id: { ...message.id, msgId: `pose-${seq}` } };
}
