import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import { createRoomMessage, createServerIngressFixture } from './ws-queue-box-server-ingress-fixture.ts';

const createFastMessage = (): ALMessage => ({ ...createRoomMessage(), delivery: { reliability: 'fast', ack: 'none' } });

describe('a message sent as fast, at the WebSocket service', () => {
    it('goes to the fast callback in the sender\'s scope, whatever its topic, and never to the inbox', async () => {
        const { service, admission, delivered } = await createServerIngressFixture();
        service.authorizeInboundMessagesWith({ sendNacks: false, authorize: async () => ({ authorized: true }) });
        const handed: (readonly [string, ALMessage, StateScope])[] = [];
        const message = createFastMessage();
        service
            .onDirectMessageDo(message.route.topicId, { onMessage: async (...given) => void handed.push(['topic', ...given]) })
            .onFastMessageDo({ onMessage: async (...given) => void handed.push(['fast', ...given]) });

        expect((await service.acceptIncomingMessage(message, 'session-1')).right).toEqual({ kind: 'admitted' });

        expect(handed).toEqual([['fast', message, { applicationId: 'app', workspaceId: 'workspace' }]]);
        expect([admission.data.size, delivered]).toEqual([0, []]);
    });

    it('is refused, and not stored in its place, while nothing delivers fast messages', async () => {
        const { service, admission, delivered } = await createServerIngressFixture();
        service.authorizeInboundMessagesWith({ sendNacks: false, authorize: async () => ({ authorized: true }) });

        expect((await service.acceptIncomingMessage(createFastMessage(), 'session-1')).left).toEqual({
            code: 'unsupported',
            message: 'This server delivers no fast message'
        });

        expect([admission.data.size, delivered]).toEqual([0, []]);
    });
});
