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
import { LIVE_ROOM_OUTSIDE_TOPIC_ID } from './live-room-cluster-fixture.ts';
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

        const republication = await republishRallarServerWsLiveCopy({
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
        expect(republication).toEqual({ outcome: 'published', recipientCount: 1 });
    });

    it('publishes a send that names no room again to its addressees as they are now, and nothing for a refused one', async () => {
        // Pins D16 (a): a send with no room authorizes with no audience, which a refused resend also yielded, so both
        // were dropped, or both published.
        const send = createLiveRoomSend({ msgId: 'm-1', nowMs: NOW_MS, lifetimeMs: 10_000, ack: 'none' });
        const worldBroadcast: ALMessage = {
            ...send,
            route: { ...send.route, topicId: LIVE_ROOM_OUTSIDE_TOPIC_ID },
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
            .toEqual([{ outcome: 'published', recipientCount: 0 }, { outcome: 'refused' }]);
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
            .toEqual([{ outcome: 'transport-failed' }, { outcome: 'refused' }]);
        expect(published.map(({ recipientPeerIds }) => recipientPeerIds)).toEqual([['r1', 'r2']]);
    });

    it('leaves the sender out of the admitted audience it publishes a room send again to', async () => {
        // Pins the origin written its own message: an unpublished room send is owed the audience it was admitted to,
        // which names its sender, and the sender is live in the room.
        const stored = createLiveRoomSend({ msgId: 'm-1', nowMs: NOW_MS, lifetimeMs: 10_000, ack: 'none' });
        const published: RallarServerWsLiveCopy[] = [];

        await republishRallarServerWsLiveCopy({
            resend: {
                message: stored,
                source: SOURCE,
                recipientPeerIds: [LIVE_ROOM_ORIGIN, 'r1', 'r2'],
                senderPrincipalId: LIVE_ROOM_ORIGIN,
                deadlineAtMs: NOW_MS + 10_000
            },
            readAudience: async () => ({ authorized: true, audience: createAudience([LIVE_ROOM_ORIGIN, 'r1', 'r2']) }),
            publish: async (copy) => {
                published.push(copy);
                return toPublication(copy, false);
            },
            nowEpochMs: NOW_MS + 2_000
        });

        expect(published.map(({ recipientPeerIds }) => recipientPeerIds)).toEqual([['r1', 'r2']]);
    });

    it('publishes nothing for a room message whose resend names no recipients, rather than to its whole room', async () => {
        // Pins "no room" read from a missing recipient list, which would hand a room message on unnarrowed.
        const stored = createLiveRoomSend({ msgId: 'm-1', nowMs: NOW_MS, lifetimeMs: 10_000, ack: 'none' });
        const published: RallarServerWsLiveCopy[] = [];

        const republication = await republishRallarServerWsLiveCopy({
            resend: { message: stored, source: SOURCE, recipientPeerIds: undefined, senderPrincipalId: LIVE_ROOM_ORIGIN, deadlineAtMs: NOW_MS + 10_000 },
            readAudience: async () => ({ authorized: true, audience: createAudience() }),
            publish: async (copy) => {
                published.push(copy);
                return toPublication(copy, false);
            },
            nowEpochMs: NOW_MS + 2_000
        });

        expect([republication, published]).toEqual([{ outcome: 'owed-to-nobody' }, []]);
    });

    it('answers the recipients it published a room copy to, cut to those still live, and a resend owed to nobody live', async () => {
        // Pins a resend counted as a republication to every owed recipient, or to a recipient whose session went away,
        // though the router wrote that recipient nothing.
        const stored = createLiveRoomSend({ msgId: 'm-1', nowMs: NOW_MS, lifetimeMs: 10_000, ack: 'receiver' });
        const published: RallarServerWsLiveCopy[] = [];
        const republish = async (recipientPeerIds: readonly string[]) =>
            await republishRallarServerWsLiveCopy({
                resend: { message: stored, source: SOURCE, recipientPeerIds, senderPrincipalId: LIVE_ROOM_ORIGIN, deadlineAtMs: NOW_MS + 10_000 },
                readAudience: async () => ({ authorized: true, audience: createAudience(['r1']) }),
                publish: async (copy) => {
                    published.push(copy);
                    return toPublication(copy, false);
                },
                nowEpochMs: NOW_MS + 2_000
            });

        expect([await republish(['r1', 'r2']), await republish(['r2'])])
            .toEqual([{ outcome: 'published', recipientCount: 1 }, { outcome: 'owed-to-nobody' }]);
        expect(published.map(({ recipientPeerIds }) => recipientPeerIds)).toEqual([['r1']]);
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

/** The room as it is now: these sessions, the two recipients by default, all live. */
function createAudience(sessionIds: readonly string[] = ['r1', 'r2']): RallarServerWsRoomAudience {
    return {
        targets: ROOM_TARGETS,
        sessions: sessionIds.map((sessionId) => ({
            ...createActiveGroupPresenceSessionFixture({ ...LIVE_ROOM_REF, principalId: sessionId, sessionId }),
            expiresAtEpochMs: Number.MAX_SAFE_INTEGER
        })),
        snapshotVersion: 3,
        recipientConnectionGenerationIds: {}
    };
}
