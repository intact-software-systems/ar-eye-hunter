import { describe, expect, it } from 'vitest';

import { isRallarServerWsRefusedLivePublication } from '@shared/api/ws-topic-policy/is-rallar-server-ws-refused-live-publication.ts';
import type { RallarServerWsTopicDeclarations } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';

import {
    createLivePublication,
    createWorldSend,
    NO_DECLARATIONS,
    SERVER_PEER_ID,
    toUnicast
} from './ws-topic-policy-messages.ts';

const DECLARATIONS: RallarServerWsTopicDeclarations = {
    ...NO_DECLARATIONS,
    topics: [
        { topicId: 'app.stored', participation: 'members', fanout: 'outbox' },
        { topicId: 'app.live', participation: 'members', fanout: 'live-only' },
        { topicId: 'app.silent', participation: 'members', fanout: 'none' }
    ]
};

describe('isRallarServerWsRefusedLivePublication', () => {
    it('refuses a live publication on an outbox topic, and admits it on a live-only or none topic', () => {
        const refused = (topicId: string) => isRallarServerWsRefusedLivePublication(DECLARATIONS, createLivePublication(topicId, 'a.v1'), SERVER_PEER_ID);

        expect(refused('app.stored')).toBe(true);
        expect(refused('app.live')).toBe(false);
        expect(refused('app.silent')).toBe(false);
    });

    it('admits a message that is not a live publication on an outbox topic', () => {
        expect(isRallarServerWsRefusedLivePublication(DECLARATIONS, createWorldSend('app.stored', 'a.v1'), SERVER_PEER_ID))
            .toBe(false);
    });

    it('refuses a live publication a proxy route publishes through the outbox', () => {
        const declarations = {
            ...DECLARATIONS,
            proxyRoutes: [{ from: { topicId: 'app.live' }, fanout: 'outbox' }]
        } satisfies RallarServerWsTopicDeclarations;

        expect(isRallarServerWsRefusedLivePublication(declarations, createLivePublication('app.live', 'a.v1'), SERVER_PEER_ID))
            .toBe(true);
    });

    it('admits a live publication on an outbox topic whose proxy route suppresses the outbox and publishes live', () => {
        const declarations = {
            ...DECLARATIONS,
            proxyRoutes: [{ from: { topicId: 'app.stored' }, fanout: 'live-only', suppressDefaultFanout: true }]
        } satisfies RallarServerWsTopicDeclarations;

        expect(
            isRallarServerWsRefusedLivePublication(declarations, createLivePublication('app.stored', 'a.v1'), SERVER_PEER_ID)
        ).toBe(false);
    });

    it('admits a live publication on an outbox topic unicast to the server: it ends at the server\'s handlers', () => {
        const toServer = toUnicast(createLivePublication('app.stored', 'a.v1'), SERVER_PEER_ID);

        expect(isRallarServerWsRefusedLivePublication(DECLARATIONS, toServer, SERVER_PEER_ID)).toBe(false);
    });
});
