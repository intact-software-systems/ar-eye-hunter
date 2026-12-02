import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { acceptWsQueueBoxClientControlMessage } from '@shared/services/ws-queue-box-client/ws-queue-box-client-receipt-tracking.ts';

import { createServerOrderingReport, createServerReceipt } from '../alm/outbound-runtime-test-fixture.ts';

describe('the WS client\'s routing of its server\'s controls', () => {
    it.each(
        [
            { label: 'a receipt', control: () => createServerReceipt(createOrderedSend(), 'admitted', ['b']), owner: 'acceptReceipt' },
            { label: 'an ordering report', control: () => createServerOrderingReport(createOrderedSend(), ['b']), owner: 'acceptOrderingReport' }
        ] as const
    )('hands $label to its own admission', async ({ control, owner }) => {
        const admitted: string[] = [];
        const toAdmission = (name: string) => async () => {
            admitted.push(name);
            return { kind: 'committed' as const };
        };
        const runtime = {
            acceptReceipt: toAdmission('acceptReceipt'),
            acceptOrderingReport: toAdmission('acceptOrderingReport'),
            acceptControlMessage: toAdmission('acceptControlMessage')
        };

        await acceptWsQueueBoxClientControlMessage(runtime as unknown as ALOutboundMessageRuntime<never>, control());

        expect(admitted).toEqual([owner]);
    });
});

function createOrderedSend(): ALMessage {
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'origin',
        route: newALRoute('room.chat', 'room-1', 'ordered'),
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: {},
        options: { ttlMs: 30_000, groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' } }
    });
    return { ...message, ordering: { orderingKey: 'chat', seq: 2 } };
}
