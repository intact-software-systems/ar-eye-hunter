import { describe, expect, it } from 'vitest';

import { isRallarServerWsLiveOnlyMessage } from '@shared/api/ws-topic-policy/is-rallar-server-ws-live-only-message.ts';
import type { RallarServerWsTopicDeclarations } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';

import { createWorldSend, NO_DECLARATIONS, SERVER_PEER_ID } from './ws-topic-policy-messages.ts';

const DECLARATIONS: RallarServerWsTopicDeclarations = {
    ...NO_DECLARATIONS,
    topics: [
        { topicId: 'app.stored', participation: 'members', fanout: 'outbox' },
        { topicId: 'app.live', participation: 'members', fanout: 'live-only' },
        { topicId: 'app.silent', participation: 'members', fanout: 'none' }
    ],
    proxyRoutes: []
};

describe('isRallarServerWsLiveOnlyMessage', () => {
    const isLiveOnly = (declarations: RallarServerWsTopicDeclarations, topicId: string) =>
        isRallarServerWsLiveOnlyMessage(declarations, createWorldSend(topicId, 'a.v1'), SERVER_PEER_ID);

    it('reads each topic by its own fanout, and one the server does not declare by the default', () => {
        const stored = { ...DECLARATIONS, defaultFanout: 'outbox' as const };

        expect(['app.stored', 'app.live', 'app.silent'].map((topicId) => isLiveOnly(DECLARATIONS, topicId))).toEqual([false, true, false]);
        expect([isLiveOnly({ ...DECLARATIONS, defaultFanout: 'live-only' }, 'app.other'), isLiveOnly(stored, 'app.other')]).toEqual([true, false]);
    });

    it('is live only beside a proxy route that sends nothing itself and leaves the topic its live copy', () => {
        expect(isLiveOnly({ ...DECLARATIONS, proxyRoutes: [{ from: { topicId: 'app.live' }, fanout: 'none' }] }, 'app.live')).toBe(true);
    });

    it('is not live only when a proxy route stores a copy, or suppresses every copy but its own none', () => {
        const from = { topicId: 'app.live' };

        expect(isLiveOnly({ ...DECLARATIONS, proxyRoutes: [{ from, fanout: 'outbox' }] }, 'app.live')).toBe(false);
        expect(isLiveOnly({ ...DECLARATIONS, proxyRoutes: [{ from, fanout: 'none', suppressDefaultFanout: true }] }, 'app.live')).toBe(false);
    });
});
