import { describe, expect, it } from 'vitest';

import { computeGroupMoveDeadline, validateGroupMoveDeadline } from '@shared-server/rallar-system/group-state/move/compute-group-move-mutation.ts';
import { computeGroupMove } from '@shared-server/rallar-system/group-state/move/compute-group-move.ts';
import { groupMoveClaimSlots } from '@shared-server/rallar-system/group-state/move/group-move-claims.ts';
import type { GroupMoveDepartureDeadline } from '@shared-server/rallar-system/group-state/move/group-move-deadline.ts';
import type { GroupMoveService } from '@shared-server/rallar-system/group-state/move/group-move-service.ts';
import type { PartyRecord } from '@shared-server/rallar-system/parties/persistence/party-record.ts';
import type { RuntimeStateEntry } from '@shared-server/runtime-state/runtime-state-repository.ts';
import { decodePersistedALMessageRow } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { GroupMove } from '@shared/api/mutation/group-move.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import { createGroupAuthorityRead, groupRef, presenceFor } from '../mutation/group-mutation-test-runtime.ts';

function sourceRoom(): GroupSnapshot {
    const read = createGroupAuthorityRead({ activeMemberCount: 2 }, {
        activeMemberPrincipalIds: ['alice', 'bob']
    });
    if (!read.group || !read.activeMembers) {
        throw new Error('Expected the room fixture');
    }
    return {
        group: read.group.value,
        members: read.activeMembers,
        activeSessions: [presenceFor('alice', 'alice-session', 'alice-generation'), presenceFor('bob', 'bob-session', 'bob-generation')],
        causalRevision: { groupRevision: 1, presenceRevision: 1 },
        memberCount: 2,
        onlineMemberCount: 2,
        publicationGrants: []
    };
}

interface MoveActionOptions {
    readonly principalId?: string;
    readonly party?: PartyRecord;
    readonly source?: GroupSnapshot | null;
    readonly nowEpochMs?: number;
}

function applyMove(
    proposal: GroupMove | null,
    action: 'propose' | 'confirm' | 'withdraw' | 'decline' | 'cancel' | 'commit' | 'arrive',
    options: MoveActionOptions = {}
): GroupMove {
    const principalId = options.principalId ?? 'alice';
    return computeGroupMove({
        proposal,
        partySelection: proposal?.party ?? (options.party ? { partyId: options.party.ref.partyId, rosterRevision: options.party.rosterRevision } : null),
        party: options.party ?? null,
        source: options.source === undefined ? sourceRoom() : options.source,
        sourceRef: groupRef('pure-room'),
        destination: groupRef('next-room'),
        moveId: 'move-1',
        action,
        actor: { principalId, sessionId: `${principalId}-session` },
        nowEpochMs: options.nowEpochMs ?? 2_000,
        admission: action === 'commit' ? { status: 'admitted', mutations: [] } : null
    }).fold((rejection) => {
        throw new Error(rejection.message);
    }, (move) => move);
}

function readyMove(): GroupMove {
    return applyMove(applyMove(applyMove(null, 'propose'), 'confirm'), 'confirm', { principalId: 'bob' });
}

describe('group move consent and lifecycle', () => {
    it('selects one live session per party member and keeps that selection when another tab appears', () => {
        const source = sourceRoom();
        const party: PartyRecord = {
            ref: { applicationId: source.group.applicationId, workspaceId: source.group.workspaceId, partyId: 'party' },
            status: 'active',
            leaderPrincipalId: 'alice',
            rosterRevision: 0,
            createdAtEpochMs: 1000,
            members: [{ principalId: 'alice', joinedAtEpochMs: 1000 }, { principalId: 'bob', joinedAtEpochMs: 1000 }],
            invitations: []
        };
        const proposal = applyMove(null, 'propose', {
            source: { ...source, activeSessions: [...source.activeSessions, presenceFor('bob', 'bob-z-tab', 'extra')] },
            party
        });
        expect(proposal.participants.map((participant) => participant.sessionId)).toEqual(['alice-session', 'bob-session']);
        const confirmed = applyMove(proposal, 'confirm', {
            source: { ...source, activeSessions: [...source.activeSessions, presenceFor('bob', 'bob-a-tab', 'new-extra')] },
            party
        });
        expect(confirmed.status).toBe('proposed');
        expect(confirmed.participants.map((participant) => participant.sessionId)).toEqual(['alice-session', 'bob-session']);
    });

    it('recovers a committed outcome after the source room was deleted', () => {
        const committed = applyMove(readyMove(), 'commit');

        expect(
            applyMove(committed, 'arrive', { principalId: 'bob', source: null, nowEpochMs: 130_000 }).participants.find((participant) =>
                participant.principalId === 'bob'
            )
        )
            .toMatchObject({ arrivedAtEpochMs: 130_000 });
    });

    it('pins the present player sessions and requires the organizer to confirm too', () => {
        const proposal = applyMove(null, 'propose');

        expect(proposal).toMatchObject({
            status: 'proposed',
            source: groupRef('pure-room'),
            destination: groupRef('next-room'),
            organizerSessionId: 'alice-session',
            createdAtEpochMs: 2_000,
            expiresAtEpochMs: 122_000
        });
        expect(proposal.participants.map((participant) => [participant.sessionId, participant.confirmedAtEpochMs]))
            .toEqual([['alice-session', null], ['bob-session', null]]);
    });

    it('requires every participant to confirm before the organizer can commit', () => {
        const onlyAlice = applyMove(applyMove(null, 'propose'), 'confirm');

        expect(() => applyMove(onlyAlice, 'commit')).toThrow('Every player must confirm');
        expect(applyMove(onlyAlice, 'confirm', { principalId: 'bob' }).status).toBe('proposed');
        expect(applyMove(readyMove(), 'commit').status).toBe('committed');
    });

    it('does not give another participant the organizer commit authority', () => {
        expect(() => applyMove(readyMove(), 'commit', { principalId: 'bob' })).toThrow('Only the move organizer');
    });

    it('withdraws just that participant consent and blocks the move', () => {
        const withdrawn = applyMove(readyMove(), 'withdraw', { principalId: 'bob' });

        expect(withdrawn.participants.map((participant) => participant.confirmedAtEpochMs)).toEqual([2_000, null]);
        expect(() => applyMove(withdrawn, 'commit')).toThrow('Every player must confirm');
    });

    it('cancels for everyone when a participant declines', () => {
        expect(applyMove(readyMove(), 'decline', { principalId: 'bob' })).toMatchObject({ status: 'cancelled', reason: 'participant-declined' });
    });

    it('does not inherit consent across a replacement presence generation', () => {
        const source = sourceRoom();
        const changed = {
            ...source,
            activeSessions: source.activeSessions.map((session) =>
                session.principalId === 'bob'
                    ? { ...session, generationId: 'bob-reloaded', generationVersion: 3_000 }
                    : session
            )
        };

        expect(applyMove(readyMove(), 'commit', { source: changed }))
            .toMatchObject({ status: 'cancelled', reason: 'source-roster-changed' });
    });

    it('does not silently drop a departed player from the cohort', () => {
        const source = sourceRoom();
        const changed = { ...source, activeSessions: source.activeSessions.filter((session) => session.principalId !== 'bob') };

        expect(applyMove(readyMove(), 'commit', { source: changed }))
            .toMatchObject({ status: 'cancelled', reason: 'source-roster-changed' });
    });

    it('expires from the server clock even if no expiry worker ran', () => {
        expect(applyMove(readyMove(), 'commit', { nowEpochMs: 122_000 }))
            .toMatchObject({ status: 'expired', reason: 'proposal-expired' });
    });

    it('keeps a committed decision after organizer departure and late cancellation', () => {
        const committed = applyMove(readyMove(), 'commit');
        const empty = { ...sourceRoom(), activeSessions: [] };

        expect(applyMove(committed, 'cancel', { source: empty, nowEpochMs: 130_000 })).toEqual(committed);
        expect(
            applyMove(committed, 'arrive', { principalId: 'bob', source: empty, nowEpochMs: 130_000 }).participants.find((participant) =>
                participant.principalId === 'bob'
            )
        )
            .toMatchObject({ arrivedAtEpochMs: 130_000 });
    });

    it('does not let an unrelated account read a mutation result by guessing its move identity', () => {
        expect(() => applyMove(readyMove(), 'confirm', { principalId: 'mallory' })).toThrow('Only a selected participant');
    });

    it('leaves spectators outside the move without promoting them', () => {
        const source = sourceRoom();
        const spectating = {
            ...source,
            members: source.members.map((member) => member.principalId === 'bob' ? { ...member, role: 'spectator' as const } : member)
        };

        expect(applyMove(null, 'propose', { source: spectating }).participants.map((participant) => participant.principalId)).toEqual(['alice']);
        expect(spectating.members.find((member) => member.principalId === 'bob')?.role).toBe('spectator');
    });
});

function departureOf(
    principalId: string,
    generation: Partial<Pick<GroupMoveDepartureDeadline, 'generationId' | 'generationVersion'>> = {}
): GroupMoveDepartureDeadline {
    return {
        kind: 'participant-departure',
        source: groupRef('pure-room'),
        moveId: 'move-1',
        sessionId: `${principalId}-session`,
        generationId: generation.generationId ?? `${principalId}-generation`,
        generationVersion: generation.generationVersion ?? 1_000,
        departedAtEpochMs: 5_000
    };
}

function storedMoveEntry(key: string, value: object): RuntimeStateEntry {
    return { key, value: JSON.stringify(value), expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP, updatedTimestamp: '1', revision: 3 };
}

function departureRead(move: GroupMove, command: GroupMoveDepartureDeadline, nowEpochMs = 5_000): GroupMoveService.DeadlineRead {
    const identity = { source: move.source, moveId: move.moveId };
    const record = { move, credentials: [] };
    const claims = groupMoveClaimSlots(identity, move.participants).map((slot) => {
        const value = { ...identity, principalId: slot.principalId };
        return { ...slot, current: move.status === 'proposed' ? { entry: storedMoveEntry(slot.key, value), value } : null };
    });
    return {
        serviceId: 'move-test',
        finishedRetentionMs: 86_400_000,
        command,
        traceId: 'departure-test',
        nowEpochMs,
        storage: { identity, record: { entry: storedMoveEntry('move', record), value: record }, claims }
    };
}

function invalidatedPrincipals(computed: GroupMoveService.Computed): string[] {
    return computed.outbox.map((write) => decodePersistedALMessageRow(write.entry))
        .filter((message) => message.route.topicId === 'view.invalidated')
        .map((message) => JSON.parse(message.payload.resource).principalId)
        .sort();
}

describe('group move cancel on a pinned participant departure', () => {
    it.each(['alice', 'bob'])('cancels for everyone when the pinned generation of %s ended', (principalId) => {
        const read = departureRead(applyMove(null, 'propose'), departureOf(principalId));
        const computed = computeGroupMoveDeadline(read);
        expect(validateGroupMoveDeadline(read, computed)).toEqual([]);
        expect(computed).toMatchObject({
            kind: 'participant-departure',
            result: { status: 'cancelled', reason: 'source-roster-changed', completedAtEpochMs: 5_000 }
        });
        if (computed.kind !== 'participant-departure' || computed.mutation === null) {
            throw new Error('Expected a terminal departure write');
        }
        expect(computed.mutation.storage.effects.filter((effect) => effect.operation === 'delete').map((effect) => effect.namespace).sort())
            .toEqual(['group_move_participant_claims', 'group_move_participant_claims', 'group_move_source_claims']);
        expect(invalidatedPrincipals(computed.mutation)).toEqual(['alice', 'bob']);
    });

    it.each([
        ['another generation id', departureOf('bob', { generationId: 'bob-reloaded' })],
        ['another generation version', departureOf('bob', { generationVersion: 2_000 })],
        ['a session that is not pinned', departureOf('carol')]
    ])('writes nothing for %s', (_case, departure) => {
        const proposal = applyMove(null, 'propose');
        expect(computeGroupMoveDeadline(departureRead(proposal, departure)))
            .toEqual({ kind: 'participant-departure', result: proposal, mutation: null });
    });

    it('writes nothing once the move is terminal', () => {
        const committed = applyMove(readyMove(), 'commit');
        expect(computeGroupMoveDeadline(departureRead(committed, departureOf('bob'))))
            .toEqual({ kind: 'participant-departure', result: committed, mutation: null });
    });

    it('leaves a proposal past its expiry to the expiry command', () => {
        const proposal = applyMove(null, 'propose');
        expect(computeGroupMoveDeadline(departureRead(proposal, departureOf('bob'), proposal.expiresAtEpochMs)))
            .toEqual({ kind: 'participant-departure', result: proposal, mutation: null });
    });

    it('writes nothing when the move is gone', () => {
        const read = { ...departureRead(applyMove(null, 'propose'), departureOf('bob')), storage: null };
        expect(computeGroupMoveDeadline(read)).toEqual({ kind: 'participant-departure', result: null, mutation: null });
    });
});
