import { describe, expect, it } from 'vitest';

import { decodeRallarParticipantPrincipalId, readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';

import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';
import { createRevokedGroupMember } from '../shared-web/create-revoked-group-member.ts';

const snapshot = createGroupSnapshotFixture({ applicationId: 'game', workspaceId: 'default', groupId: 'room', sessionIds: ['alice', 'bob'] });

describe('game participation authority', () => {
    it('recovers the saved principal independently of the session and rejects another room or invalid membership', () => {
        const [player] = readRallarGameParticipants({
            ...snapshot,
            activeSessions: [{ ...snapshot.activeSessions[0], sessionId: 'phone' }]
        }, 1);
        expect(decodeRallarParticipantPrincipalId(player, snapshot.group)).toBe('alice');
        for (const change of [{ applicationId: 'other' }, { workspaceId: 'other' }, { groupId: 'other' }]) {
            expect(() => decodeRallarParticipantPrincipalId(player, { ...snapshot.group, ...change })).toThrow(TypeError);
        }
        for (const participationKey of ['invalid', '[]', '["game","default","room","alice","spectator",1,null,null]']) {
            expect(() => decodeRallarParticipantPrincipalId({ ...player, participationKey }, snapshot.group)).toThrow(TypeError);
        }
    });

    it('includes only live player memberships and excludes watchers, expired leases and archived rooms', () => {
        expect(readRallarGameParticipants(snapshot, 1).map((entry) => entry.sessionId)).toEqual(['alice', 'bob']);
        expect(readRallarGameParticipants({ ...snapshot, members: snapshot.members.map((member) => ({ ...member, role: 'spectator' })) }, 1)).toEqual([]);
        expect(readRallarGameParticipants(snapshot, 60_000)).toEqual([]);
        expect(readRallarGameParticipants(undefined, 1)).toEqual([]);
        expect(readRallarGameParticipants({ ...snapshot, group: { ...snapshot.group, expiresAtEpochMs: 1 } }, 1)).toEqual([]);
    });

    it.each(['banned', 'removed'] as const)('excludes %s players from readiness despite retained sessions', (status) => {
        const revoked = {
            ...snapshot,
            members: snapshot.members.map((member) => member.principalId === 'bob' ? createRevokedGroupMember(member, status) : member)
        };
        expect(readRallarGameParticipants(revoked, 1).map((entry) => entry.sessionId)).toEqual(['alice']);
    });

    it('preserves consent identity through heartbeat and transport reconnect but changes it on membership replacement', () => {
        const initial = readRallarGameParticipants(snapshot, 1);
        const reconnected = {
            ...snapshot,
            activeSessions: snapshot.activeSessions.map((session) => ({
                ...session,
                connectionGenerationId: 'new-socket',
                lastHeartbeatAtEpochMs: 2,
                expiresAtEpochMs: 60_002
            }))
        };
        expect(readRallarGameParticipants(reconnected, 2)).toEqual(initial);
        const rejoined = {
            ...reconnected,
            members: snapshot.members.map((member) => ({ ...member, updated: { ...member.updated, requestId: 'join-again' } }))
        };
        expect(readRallarGameParticipants(rejoined, 2).map((entry) => entry.participationKey)).not.toEqual(initial.map((entry) => entry.participationKey));
    });
});
