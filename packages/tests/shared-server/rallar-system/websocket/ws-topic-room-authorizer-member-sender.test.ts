// D1 cited below is the maintainer's ruling on the live-path resend of R16 in plans/active/alm-v1-production-readiness.md:
// a resend's sender is judged by its room membership, not by its presence.
import { describe, expect, it } from 'vitest';

import type {
    RallarServerWsRoomAuthorizationDecision,
    RallarServerWsRoomAuthorizationInput
} from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import { newALBroadcastMessage, newALEventRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';

import {
    createGroupSnapshot,
    createTestGroupRoomWsAuthorizer,
    withGroupStatus,
    withMemberStatus
} from './ws-topic-room-authorizer-fixture.ts';

const NOW_MS = 2_000_000_000_000;
const ROOM = createGroupSnapshot({
    groupId: 'resend-room',
    applicationId: 'app-1',
    workspaceId: 'workspace-a',
    sessionIds: ['session-a', 'session-b'],
    snapshotVersion: 3
});
const BROADCAST = newALBroadcastMessage({
    createdAtEpochMs: NOW_MS,
    senderId: 'session-a',
    route: newALEventRoute('room.chat', ROOM.group.groupId, 'msg-1'),
    scope: 'room',
    typeId: 'chat.message.v1',
    resource: { text: 'hello' },
    options: { groupRef: ROOM.group }
});

describe('the room authorizer names the sender it admitted, and judges a resend\'s sender as that member', () => {
    it('names the sender\'s member identity in its allowed answer, for a broadcast, a listed broadcast and a unicast', async () => {
        // Pins an allowed answer the resend cannot judge the sender by: a schedule entry would then carry no member.
        const listed: ALMessage = { ...BROADCAST, targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM.group, recipientPeerIds: ['session-b'] } };
        const unicast: ALMessage = { ...BROADCAST, targets: { mode: 'unicast', toPeerId: 'session-b', groupRef: ROOM.group } };

        const decisions = await Promise.all([BROADCAST, listed, unicast].map((message) => authorize(ROOM, { message })));

        expect(decisions.map(toSenderPrincipalId)).toEqual(['session-a', 'session-a', 'session-a']);
    });

    it('allows a resend whose sender has no live session in the room, with the room\'s audience as it is now', async () => {
        // Pins D1: a sender that lost its connection after sending does not stop the repair of its message.
        const senderGone = withoutSession(ROOM, 'session-a');

        const firstHandOn = await authorize(senderGone, { message: BROADCAST });
        const resend = await authorize(senderGone, { message: BROADCAST, resendSenderPrincipalId: 'session-a' });

        expect(isAllowed(firstHandOn)).toBe(false);
        expect(resend).toEqual({
            authorized: true,
            audience: {
                targets: BROADCAST.targets,
                sessions: senderGone.activeSessions,
                snapshotVersion: 3,
                recipientConnectionGenerationIds: {}
            },
            senderPrincipalId: 'session-a'
        });
    });

    it('refuses a resend for a removed, banned or spectator sender, an ended guest, and a halted, closed, expired or blocked room', async () => {
        // Pins a resend that skips the refusals a ban, a role, a lease or the room's state is for.
        const senderGone = withoutSession(ROOM, 'session-a');
        const rooms: Record<string, GroupSnapshot> = {
            removed: withMemberStatus(senderGone, 'removed'),
            banned: withMemberStatus(senderGone, 'banned'),
            spectator: withMember(senderGone, 'session-a', (member) => ({ ...member, role: 'spectator' })),
            'guest access ended': withMember(senderGone, 'session-a', (member) => ({ ...member, guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: 2 } })),
            halted: { ...senderGone, group: { ...senderGone.group, transportState: 'halted' } },
            closed: { ...senderGone, group: withGroupStatus(senderGone.group, 'archived') },
            expired: { ...senderGone, group: { ...senderGone.group, expiresAtEpochMs: NOW_MS - 1 } }
        };
        const refusals = Object.fromEntries(
            await Promise.all(
                Object.entries(rooms).map(async (
                    [name, snapshot]
                ) => [name, toRefusalReason(await authorize(snapshot, { message: BROADCAST, resendSenderPrincipalId: 'session-a' }))])
            )
        );
        const blocked = await authorize(
            { ...senderGone, group: { ...senderGone.group, lifecycleState: 'forming' } },
            { message: BROADCAST, resendSenderPrincipalId: 'session-a' },
            'blocked-until-active'
        );

        expect({ ...refusals, 'blocked until active': toRefusalReason(blocked) }).toEqual({
            removed: 'membership-fenced',
            banned: 'membership-fenced',
            spectator: 'unauthorized',
            'guest access ended': 'unauthorized',
            halted: 'unauthorized',
            closed: 'unauthorized',
            expired: 'unauthorized',
            'blocked until active': 'unauthorized'
        });
    });
});

interface AuthorizeInput {
    readonly message: ALMessage;
    readonly resendSenderPrincipalId?: string;
}

async function authorize(
    snapshot: GroupSnapshot,
    { message, resendSenderPrincipalId }: AuthorizeInput,
    preActivationAppData: 'allowed' | 'blocked-until-active' = 'allowed'
): Promise<RallarServerWsRoomAuthorizationDecision> {
    const authorizer = createTestGroupRoomWsAuthorizer({
        readGroupSnapshot: () => snapshot,
        readPreActivationAppData: () => preActivationAppData,
        nowEpochMs: () => NOW_MS
    });
    const input: RallarServerWsRoomAuthorizationInput = {
        message,
        topic: { participation: 'members' },
        roomId: ROOM.group.groupId,
        senderId: 'session-a',
        topicId: message.route.topicId,
        typeId: message.payload.typeId,
        ...(resendSenderPrincipalId === undefined ? {} : { resendSenderPrincipalId })
    };
    return await authorizer(input);
}

function withoutSession(snapshot: GroupSnapshot, sessionId: string): GroupSnapshot {
    const activeSessions = snapshot.activeSessions.filter((session) => session.sessionId !== sessionId);
    return { ...snapshot, activeSessions, onlineMemberCount: activeSessions.length };
}

function withMember(snapshot: GroupSnapshot, principalId: string, update: (member: GroupMember) => GroupMember): GroupSnapshot {
    return {
        ...snapshot,
        members: snapshot.members.map((member) => member.principalId === principalId ? update(member) : member)
    };
}

function isAllowed(decision: RallarServerWsRoomAuthorizationDecision): boolean {
    return decision === true || (decision !== false && decision.authorized);
}

function toSenderPrincipalId(decision: RallarServerWsRoomAuthorizationDecision): string | undefined {
    return typeof decision === 'object' && decision.authorized ? decision.senderPrincipalId : undefined;
}

function toRefusalReason(decision: RallarServerWsRoomAuthorizationDecision): string | undefined {
    return typeof decision === 'object' && !decision.authorized ? decision.reason : `allowed: ${JSON.stringify(decision)}`;
}
