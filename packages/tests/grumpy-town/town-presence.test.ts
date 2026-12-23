// @vitest-environment happy-dom
import { expect, it } from 'vitest';

import { canIssueGroupPresenceLease } from '@shared-web/browser/session/group-presence-policy.ts';
import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { changeRoomDirectorSuccession } from '@shared/api/room-directors/change-room-director-succession.ts';
import {
    resolveRoomDirectorSuccessionCommand,
    type ResolveRoomDirectorSuccessionCommandInput,
    type RoomDirectorSuccessionSeat
} from '@shared/api/room-directors/resolve-room-director-succession-command.ts';
import { readRoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { townHostPolicy } from '../../../apps/grumpy-town/src/match/town-host-policy.ts';
import { TownMatchRoom } from '../../../apps/grumpy-town/src/match/town-match-room.ts';
import { townGroupPresence } from '../../../apps/grumpy-town/src/online/town-server.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

function decideTownHost(
    room: GroupSnapshot,
    seat: RoomDirectorSuccessionSeat,
    compareDeadline: ResolveRoomDirectorSuccessionCommandInput['compareDeadline']
) {
    return resolveRoomDirectorSuccessionCommand({
        appointment: readRallarGroupDirectorAppointment(room.group.metadata) ?? null,
        succession: readRoomDirectorSuccession(room.group.metadata),
        seat,
        initialPolicy: townHostPolicy,
        compareDeadline
    });
}

function acceptTownHost(room: GroupSnapshot, seat: RoomDirectorSuccessionSeat, nowEpochMs: number): GroupSnapshot {
    const command = decideTownHost(room, seat, (deadline) => deadline <= nowEpochMs ? 'at-or-after' : 'before');
    if (!command) {
        throw new Error('Expected a host command.');
    }
    const result = changeRoomDirectorSuccession({ snapshot: room, actor: seat, command, nowEpochMs });
    if (!('metadata' in result)) {
        throw new Error(result.message);
    }
    return { ...room, group: { ...room.group, metadata: result.metadata } };
}

function rejectUnexpectedCall(): never {
    throw new Error('Reading the wait text uses no room command.');
}

function readHostWaitReason(room: GroupSnapshot, seat: RoomDirectorSuccessionSeat): string | undefined {
    const status = () => ({
        role: 'none',
        state: 'none',
        isDirector: false,
        isFresh: false,
        active: false,
        freshness: 'none',
        nowEpochMs: 0
    } as const);
    const browser: TownMatchRoom.Browser = {
        compareDeadline: () => 'before',
        deadlineAfter: () => 0,
        isConnected: () => true,
        session: () => ({
            clientId: seat.principalId,
            sessionId: seat.sessionId,
            username: seat.principalId,
            accessToken: 'test',
            expiresAtEpochMs: 60_000
        }),
        rooms: {
            current: () => room,
            state: () => ({ rooms: [], members: [] }),
            changeDirector: rejectUnexpectedCall,
            session: rejectUnexpectedCall
        },
        director: {
            status,
            createRelay: () => ({
                status,
                sendIntent: rejectUnexpectedCall,
                sendOutput: rejectUnexpectedCall,
                sendHeartbeat: rejectUnexpectedCall,
                sendSnapshot: rejectUnexpectedCall,
                requestSync: rejectUnexpectedCall,
                stop() {}
            })
        },
        rtc: { disconnectPeer: rejectUnexpectedCall }
    };
    return new TownMatchRoom({ browser, timers: createDefaultTimers() }, room.group).getView().appointmentEligibility.reason;
}

it('can complete a renewal spanning three WAN operations before its whole-attempt deadline', () => {
    const threeObservedRoundTripsMs = 3 * 591;
    expect(townGroupPresence.requestTimeoutMs).toBeGreaterThan(threeObservedRoundTripsMs);
});

it('keeps room renewals eligible when a clock sample spans the observed 3.2-second server stall', () => {
    expect(canIssueGroupPresenceLease(townGroupPresence, 3_200)).toBe(true);
    expect(canIssueGroupPresenceLease(townGroupPresence, townGroupPresence.leaseMs)).toBe(false);
});

it('lets a survivor claim a silent host inside the 14.5-second recovery budget, with time left to resume', () => {
    const fixture = createGroupSnapshotFixture({ applicationId: 'grumpy-town', workspaceId: 'test', groupId: 'market', sessionIds: ['owner', 'friend'] });
    const empty = {
        ...fixture,
        activeSessions: fixture.activeSessions.map((session) => ({
            ...session,
            expiresAtEpochMs: session.sessionId === 'owner' ? townGroupPresence.leaseMs : 30_000
        }))
    };
    const owner = { principalId: 'owner', sessionId: 'owner', role: 'owner' as const };
    const configured = acceptTownHost(empty, owner, 0);
    const hosted = acceptTownHost(configured, owner, 0);
    expect(readRallarGroupDirectorAppointment(hosted.group.metadata)).toMatchObject({ principalId: 'owner', epoch: 1 });

    const friend = { principalId: 'friend', sessionId: 'friend', role: 'member' as const };
    expect(decideTownHost(hosted, friend, (deadline) => deadline <= 3_200 ? 'at-or-after' : 'before')).toBeUndefined();
    expect(readHostWaitReason(hosted, friend)).toBe('Waiting for the host or the next eligible player.');
    expect(readHostWaitReason(hosted, { ...friend, sessionId: 'unconfirmed' })).toBe('Waiting for the host or the next eligible player.');
    const claimed = acceptTownHost(hosted, friend, 11_500);
    expect(readRallarGroupDirectorAppointment(claimed.group.metadata)).toMatchObject({ principalId: 'friend', epoch: 2 });
});

it('tells a member of a town that never had a host that an organizer must start the first match', () => {
    const town = createGroupSnapshotFixture({ applicationId: 'grumpy-town', workspaceId: 'test', groupId: 'market', sessionIds: ['owner', 'friend'] });
    const friend = { principalId: 'friend', sessionId: 'friend', role: 'member' as const };
    expect(decideTownHost(town, friend, () => 'at-or-after')).toBeUndefined();
    expect(readHostWaitReason(town, friend)).toBe('An organizer must start the first match.');
    expect(readHostWaitReason(town, { ...friend, sessionId: 'unconfirmed' })).toBe('Waiting for the host or the next eligible player.');
});
