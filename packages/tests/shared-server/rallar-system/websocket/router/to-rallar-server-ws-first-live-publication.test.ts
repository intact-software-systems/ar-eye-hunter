import { describe, expect, it } from 'vitest';

import type {
    RallarServerWsPublishResult,
    RallarServerWsRouterOptions
} from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import { toRallarServerWsFirstLivePublication } from '@shared-server/rallar-system/websocket/router/to-rallar-server-ws-first-live-publication.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';

import { createLiveRoomSend, LIVE_ROOM_ORIGIN } from './live-room.ts';
import { createRecordingLiveWsPublication } from './recording-live-ws-publication.ts';

const SEND = createLiveRoomSend({ msgId: 'm-1', nowMs: 1_800_000_000_000, lifetimeMs: 10_000, ack: 'receiver' });
const SOURCE: ALInboundMessageRuntime.Source = {
    kind: 'ws-client',
    peerId: LIVE_ROOM_ORIGIN,
    authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' },
    groupRecipientPeerIds: [LIVE_ROOM_ORIGIN, 'r1']
};
const LIVE_ONLY: RallarServerWsPublishResult = { fanout: 'live-only', status: 'cluster-published', message: SEND, entries: [] };
const LIVE_PUBLICATION: RallarServerWsRouterOptions['livePublication'] = createRecordingLiveWsPublication().livePublication;

describe('the first live publication the router reports to the resend', () => {
    it('reports the live-only fan-out of a members topic over a live publication, with the message it published', () => {
        expect(toRallarServerWsFirstLivePublication({
            result: LIVE_ONLY,
            source: SOURCE,
            senderPrincipalId: LIVE_ROOM_ORIGIN,
            topic: { participation: 'members' },
            livePublication: LIVE_PUBLICATION
        })).toEqual({ message: SEND, source: SOURCE, senderPrincipalId: LIVE_ROOM_ORIGIN });
    });

    it('reports nothing for a topic that needs a grant, an outbox fan-out, or a server with no live publication', () => {
        // Pins D2's granted-topic limit, an outbox topic that repairs itself, and slice 4's server with no live
        // publication: each would be resent without the rule.
        const granted = toRallarServerWsFirstLivePublication({
            result: LIVE_ONLY,
            source: SOURCE,
            senderPrincipalId: LIVE_ROOM_ORIGIN,
            topic: { participation: 'granted', serverProducerIds: [] },
            livePublication: LIVE_PUBLICATION
        });
        const outbox = toRallarServerWsFirstLivePublication({
            result: { ...LIVE_ONLY, fanout: 'outbox', status: 'queued-outbox' },
            source: SOURCE,
            senderPrincipalId: LIVE_ROOM_ORIGIN,
            topic: { participation: 'members' },
            livePublication: LIVE_PUBLICATION
        });
        const noLivePublication = toRallarServerWsFirstLivePublication({
            result: LIVE_ONLY,
            source: SOURCE,
            senderPrincipalId: LIVE_ROOM_ORIGIN,
            topic: { participation: 'members' },
            livePublication: undefined
        });
        expect([granted, outbox, noLivePublication]).toEqual([undefined, undefined, undefined]);
    });
});
