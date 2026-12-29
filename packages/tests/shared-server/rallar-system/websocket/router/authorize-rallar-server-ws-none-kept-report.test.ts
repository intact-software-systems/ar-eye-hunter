import { describe, expect, it } from 'vitest';

import { authorizeRallarServerWsNoneKeptReport } from '@shared-server/rallar-system/websocket/router/authorize-rallar-server-ws-none-kept-report.ts';
import type { RallarServerWsTopicAccess } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import { createGroupRoomWsAuthorizer } from '@shared-server/rallar-system/websocket/ws-topic-room-authorizer.ts';
import type { GroupMember, GroupPresenceSession, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import { toTestALNackPayload } from '../../../../al-control-test-payloads.ts';
import { createTestGroup } from '../../../../create-test-group.ts';

const ROOM: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const FEED = 'room.feed';
const PLAYERS = Array.from({ length: 200 }, (_, index) => `player-${index}`);

describe('the room\'s audience behind a none-kept report', () => {
    it.each<[string, RallarServerWsTopicAccess]>([
        ['open to members', { participation: 'members' }],
        ['granted', { participation: 'granted', serverProducerIds: [] }]
    ])('is computed once for 199 names on a topic %s, and each is judged', async (_, access) => {
        const [reporter, ...others] = PLAYERS;
        const mute = others[7]!;
        const audiences = { computed: 0 };

        const authorization = await authorizeRallarServerWsNoneKeptReport({
            report: toReport(reporter!, others),
            registry: { find: () => undefined, resolveAccess: () => access },
            authorizeRoomMessage: createRoomAuthorizer(mute, audiences)
        });

        const publishers = access.participation === 'members' ? others : others.filter((player) => player !== mute);
        expect(authorization).toEqual({ authorized: true, roomAudience: { recipientPeerIds: publishers, snapshotVersion: 1 } });
        expect(audiences.computed).toBe(1);
    });
});

/** Every player is in the room; `mute` holds no publish. Each computed audience filters the room's sessions once. */
function createRoomAuthorizer(mute: string, audiences: { computed: number; }) {
    const group = createTestGroup({ ...ROOM, snapshotVersion: 1, presenceVersion: 1, activeMemberCount: PLAYERS.length });
    const sessions = PLAYERS.map((player): GroupPresenceSession => ({
        ...ROOM,
        principalId: player,
        sessionId: player,
        generationId: `generation-${player}`,
        connectionGenerationId: `ws-${player}`,
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: 1,
        status: 'active',
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: 2,
        expiresAtEpochMs: Number.MAX_SAFE_INTEGER,
        disconnectedAtEpochMs: null,
        disconnectReason: null
    }));
    const snapshot: GroupSnapshot = {
        causalRevision: { groupRevision: 1, presenceRevision: 1 },
        group,
        members: PLAYERS.map((principalId): GroupMember => ({
            ...ROOM,
            principalId,
            role: 'member',
            status: 'active',
            joined: group.created,
            updated: group.updated,
            left: null,
            removed: null,
            banned: null,
            invitedByPrincipalId: null,
            invitationExpiresAtEpochMs: null
        })),
        activeSessions: new Proxy(sessions, {
            get: (target, key) => {
                audiences.computed += key === 'filter' ? 1 : 0;
                return Reflect.get(target, key);
            }
        }),
        memberCount: PLAYERS.length,
        onlineMemberCount: PLAYERS.length,
        publicationGrants: PLAYERS.map((principalId) => ({
            ...ROOM,
            principalId,
            topics: { [FEED]: { publish: principalId !== mute, subscribe: true } },
            updated: group.updated
        }))
    };
    return createGroupRoomWsAuthorizer({
        readGroupSnapshot: () => snapshot,
        readPublicationAuthority: () => ({
            snapshot,
            subscriptions: PLAYERS.map((player) => ({
                sessionId: player,
                principalId: player,
                topicId: FEED,
                connectionGenerationId: `client-${player}`,
                leaseExpiresAtEpochMs: Number.MAX_SAFE_INTEGER
            })),
            liveSessionGenerations: Object.fromEntries(PLAYERS.map((player) => [player, [`client-${player}`]]))
        }),
        readPreActivationAppData: () => 'allowed',
        nowEpochMs: () => 1_000
    });
}

function toReport(reporter: string, origins: readonly string[]) {
    const [first, ...others] = origins.map((peerId) => ({ peerId, lateByMs: 110 }));
    return {
        ...toTestALNackPayload({ msgId: 'report-1', fromPeerId: reporter, toPeerId: first!.peerId, reason: 'none-kept' }),
        refusedChannel: { groupRef: ROOM, topicId: FEED, typeId: 'pose', origins: [first!, ...others] as const }
    };
}
