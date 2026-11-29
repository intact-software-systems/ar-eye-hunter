import { describe, expect, it } from 'vitest';

import type { RallarServerWsPublication } from '@shared-server/rallar-system/websocket/router/publish-rallar-server-ws-message.ts';
import type { RallarServerWsRouterOptions } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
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
const LIVE_ONLY: RallarServerWsPublication = {
    result: { fanout: 'live-only', status: 'cluster-published', message: SEND, entries: [] },
    noticeTransportFailed: false
};
const LIVE_PUBLICATION: RallarServerWsRouterOptions['livePublication'] = createRecordingLiveWsPublication().livePublication;

/** The first publication a members topic's live-only fan-out reports over a live publication. */
function reportMembersTopic(publication: RallarServerWsPublication) {
    return toRallarServerWsFirstLivePublication({
        publication,
        source: SOURCE,
        senderPrincipalId: LIVE_ROOM_ORIGIN,
        topic: { participation: 'members' },
        livePublication: LIVE_PUBLICATION
    });
}

describe('the first live publication the router reports to the resend', () => {
    it('reports a published notice and one the transport refused, with the message the router published', () => {
        // Pins ruling M7: a send whose NOTIFY failed is published again, so its failure is reported as such.
        const transportFailed: RallarServerWsPublication = {
            result: { ...LIVE_ONLY.result, status: 'failed', reason: 'NOTIFY failed' },
            noticeTransportFailed: true
        };
        expect([reportMembersTopic(LIVE_ONLY), reportMembersTopic(transportFailed)]).toEqual([
            { message: SEND, source: SOURCE, senderPrincipalId: LIVE_ROOM_ORIGIN, notice: 'published' },
            { message: SEND, source: SOURCE, senderPrincipalId: LIVE_ROOM_ORIGIN, notice: 'transport-failed' }
        ]);
    });

    it('reports nothing for a publication that failed before the transport, or ended without a notice', () => {
        // Pins a deterministic failure, such as a notice that cannot be encoded, published again at every resend.
        const encodingFailed: RallarServerWsPublication = {
            result: { ...LIVE_ONLY.result, status: 'failed', reason: 'Live WS notice is oversized (9777 bytes).' },
            noticeTransportFailed: false
        };
        const expired: RallarServerWsPublication = { ...LIVE_ONLY, result: { ...LIVE_ONLY.result, status: 'expired' } };
        expect([reportMembersTopic(encodingFailed), reportMembersTopic(expired)]).toEqual([undefined, undefined]);
    });

    it('reports nothing for a topic that needs a grant, an outbox fan-out, or a server with no live publication', () => {
        // Pins D2's granted-topic limit, an outbox topic that repairs itself, and slice 4's server with no live
        // publication: each would be resent without the rule.
        const granted = toRallarServerWsFirstLivePublication({
            publication: LIVE_ONLY,
            source: SOURCE,
            senderPrincipalId: LIVE_ROOM_ORIGIN,
            topic: { participation: 'granted', serverProducerIds: [] },
            livePublication: LIVE_PUBLICATION
        });
        const outbox = reportMembersTopic({ ...LIVE_ONLY, result: { ...LIVE_ONLY.result, fanout: 'outbox', status: 'queued-outbox' } });
        const noLivePublication = toRallarServerWsFirstLivePublication({
            publication: LIVE_ONLY,
            source: SOURCE,
            senderPrincipalId: LIVE_ROOM_ORIGIN,
            topic: { participation: 'members' },
            livePublication: undefined
        });
        expect([granted, outbox, noLivePublication]).toEqual([undefined, undefined, undefined]);
    });
});
