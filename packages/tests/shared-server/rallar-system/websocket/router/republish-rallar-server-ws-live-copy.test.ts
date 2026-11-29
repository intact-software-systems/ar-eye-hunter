import { describe, expect, it } from 'vitest';

import type { RallarServerWsPublication } from '@shared-server/rallar-system/websocket/router/publish-rallar-server-ws-message.ts';
import type { RallarServerWsRoomAudience } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import {
    republishRallarServerWsLiveCopy,
    type RallarServerWsLiveCopy,
    type RallarServerWsLiveCopyAuthorization
} from '@shared-server/rallar-system/websocket/router/republish-rallar-server-ws-live-copy.ts';
import type { ALMessage, ALTargets } from '@shared/al-contracts/al-contract.ts';
import type { WsQueueBoxServerLiveResend } from '@shared/services/ws-queue-box-server/live-resend/ws-queue-box-server-live-resend.ts';

import { createActiveGroupPresenceSessionFixture } from '../../../../shared-web/authoritative-group-fixtures.ts';
import { createLiveRoomSend, LIVE_ROOM_ORIGIN, LIVE_ROOM_REF } from './live-room.ts';

const NOW_MS = 1_800_000_000_000;
/** The receipt fixture's room send is a broadcast to this room. */
const ROOM_TARGETS: ALTargets = { mode: 'broadcast', scope: 'room', groupRef: LIVE_ROOM_REF };
const SOURCE: WsQueueBoxServerLiveResend.DueResend['source'] = {
    kind: 'ws-client',
    peerId: LIVE_ROOM_ORIGIN,
    authenticatedScope: { applicationId: LIVE_ROOM_REF.applicationId, workspaceId: LIVE_ROOM_REF.workspaceId },
    groupRecipientPeerIds: [LIVE_ROOM_ORIGIN, 'r1', 'r2']
};

describe('the router\'s republication of a live copy', () => {
    it('clamps a stored envelope whose own deadline is later to the resend\'s deadline, before authorizing and publishing it', async () => {
        // Pins a republication that sends the stored envelope as it is: a signed send keeps its own, later expiry in the
        // store, so the page would read, and the authorizer would judge, a deadline the server does not keep it for.
        const stored = createLiveRoomSend({ msgId: 'm-1', nowMs: NOW_MS, lifetimeMs: 30_000, ack: 'receiver' });
        const authorized: ALMessage[] = [];
        const published: RallarServerWsLiveCopy[] = [];

        await republishRallarServerWsLiveCopy({
            resend: { message: stored, source: SOURCE, recipientPeerIds: ['r2'], senderPrincipalId: LIVE_ROOM_ORIGIN, deadlineAtMs: NOW_MS + 5_000 },
            readAudience: async (message) => {
                authorized.push(message);
                return { authorized: true, audience: createAudience() };
            },
            publish: async (copy) => {
                published.push(copy);
                return toPublication(copy, false);
            },
            nowEpochMs: NOW_MS + 2_000
        });

        expect([...authorized, ...published.map(({ message }) => message)].map((message) => message.constraints?.expiresAtMs))
            .toEqual([NOW_MS + 5_000, NOW_MS + 5_000]);
        expect(published.map(({ recipientPeerIds }) => recipientPeerIds)).toEqual([['r2']]);
    });

    it('publishes a send that names no room again as it was first published, and nothing for a refused one', async () => {
        // Pins D16 (a): a send with no room authorizes with no audience, which a refused resend also yielded, so both
        // were dropped, or both published.
        const worldBroadcast: ALMessage = {
            ...createLiveRoomSend({ msgId: 'm-1', nowMs: NOW_MS, lifetimeMs: 10_000, ack: 'none' }),
            targets: { mode: 'broadcast', scope: 'world' }
        };
        const published: RallarServerWsLiveCopy[] = [];
        const republish = async (authorization: RallarServerWsLiveCopyAuthorization) =>
            await republishRallarServerWsLiveCopy({
                resend: {
                    message: worldBroadcast,
                    source: { ...SOURCE, groupRecipientPeerIds: undefined },
                    recipientPeerIds: undefined,
                    senderPrincipalId: undefined,
                    deadlineAtMs: NOW_MS + 10_000
                },
                readAudience: async () => authorization,
                publish: async (copy) => {
                    published.push(copy);
                    return toPublication(copy, false);
                },
                nowEpochMs: NOW_MS + 2_000
            });

        expect([await republish({ authorized: true, audience: undefined }), await republish({ authorized: false })])
            .toEqual(['settled', 'settled']);
        expect(published.map(({ audience, recipientPeerIds }) => ({ audience, recipientPeerIds })))
            .toEqual([{ audience: undefined, recipientPeerIds: undefined }]);
    });

    it('answers that the copy\'s notice transport threw, and publishes nothing for a refused room resend', async () => {
        // Pins an unpublished send dropped after a republication nobody was written, or a refused one published.
        const stored = createLiveRoomSend({ msgId: 'm-1', nowMs: NOW_MS, lifetimeMs: 10_000, ack: 'none' });
        const published: RallarServerWsLiveCopy[] = [];
        const republish = async (authorization: RallarServerWsLiveCopyAuthorization) =>
            await republishRallarServerWsLiveCopy({
                resend: { message: stored, source: SOURCE, recipientPeerIds: ['r1', 'r2'], senderPrincipalId: LIVE_ROOM_ORIGIN, deadlineAtMs: NOW_MS + 10_000 },
                readAudience: async () => authorization,
                publish: async (copy) => {
                    published.push(copy);
                    return toPublication(copy, true);
                },
                nowEpochMs: NOW_MS + 2_000
            });

        expect([await republish({ authorized: true, audience: createAudience() }), await republish({ authorized: false })])
            .toEqual(['transport-failed', 'settled']);
        expect(published.map(({ recipientPeerIds }) => recipientPeerIds)).toEqual([['r1', 'r2']]);
    });
});

/** The publication the router's publish answers for `copy`: published, or its notice's transport threw. */
function toPublication(copy: RallarServerWsLiveCopy, noticeTransportFailed: boolean): RallarServerWsPublication {
    return {
        result: noticeTransportFailed
            ? { fanout: 'live-only', status: 'failed', message: copy.message, entries: [], reason: 'NOTIFY failed' }
            : { fanout: 'live-only', status: 'cluster-published', message: copy.message, entries: [] },
        noticeTransportFailed
    };
}

/** The room as it is now: the two recipients, both live. */
function createAudience(): RallarServerWsRoomAudience {
    return {
        targets: ROOM_TARGETS,
        sessions: ['r1', 'r2'].map((sessionId) => ({
            ...createActiveGroupPresenceSessionFixture({ ...LIVE_ROOM_REF, principalId: sessionId, sessionId }),
            expiresAtEpochMs: Number.MAX_SAFE_INTEGER
        })),
        snapshotVersion: 3,
        recipientConnectionGenerationIds: {}
    };
}
