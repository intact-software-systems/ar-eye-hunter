import { expect, it } from 'vitest';

import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { computeRoomMoveListChange } from '@shared/api/room-move-lists/compute-room-move-list-change.ts';
import { decodeRoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';

import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';
import { COURT_MATCH_ID, toCourtRoomSnapshot } from '../to-court-room-snapshot.ts';

const ROOM = { applicationId: 'app', workspaceId: 'default', groupId: 'room' };
const ordinary = createGroupSnapshotFixture({ ...ROOM, sessionIds: ['ada', 'ben'] });
const court = toCourtRoomSnapshot(ordinary);

function withoutBen(snapshot: GroupSnapshot): GroupSnapshot {
    return { ...snapshot, activeSessions: snapshot.activeSessions.filter(({ sessionId }) => sessionId !== 'ben') };
}

function open(snapshot: GroupSnapshot, listId: string, list: RoomMoveListRecord | null = null) {
    return computeRoomMoveListChange(
        { snapshot, nowEpochMs: 2, list, hidden: null },
        { roomRef: snapshot.group, principalId: 'ada', sessionId: 'ada' },
        { action: 'open', listId, rulesId: 'rules@1' }
    );
}

it('opens the list of a court’s match while every seat’s player is present', () => {
    expect(open(court, COURT_MATCH_ID).outcome).toMatchObject({
        status: 'opened',
        list: { listId: COURT_MATCH_ID, seats: [{ seat: 1, principalId: 'ada' }, { seat: 2, principalId: 'ben' }] }
    });
    expect(open(withoutBen(court), COURT_MATCH_ID)).toEqual({ outcome: { status: 'refused', code: 'players-missing' }, write: null });
});

it('seats the present players of a court once its minimum is there', () => {
    const party = toCourtRoomSnapshot(createGroupSnapshotFixture({ ...ROOM, sessionIds: ['ada', 'ben', 'cleo'] }), 2);
    const { outcome, write } = open(withoutBen(party), COURT_MATCH_ID);
    expect(outcome).toMatchObject({ status: 'opened', list: { seats: [{ seat: 1, principalId: 'ada' }, { seat: 2, principalId: 'cleo' }] } });
    expect(open(party, COURT_MATCH_ID, write!.list)).toEqual({ outcome, write: null });
    const alone = { ...party, activeSessions: party.activeSessions.slice(0, 1) };
    expect(open(alone, COURT_MATCH_ID).outcome).toEqual({ status: 'refused', code: 'players-missing' });
});

it('opens no other list in a court, also after the match has a result', () => {
    expect(open(court, 'another-match').outcome).toEqual({ status: 'refused', code: 'another-match' });
    const { list } = open(court, COURT_MATCH_ID).write!;
    const reported = { ...list, reports: [{ seat: 1, value: 'won' }, { seat: 2, value: 'won' }] };
    expect(open(court, 'another-match', reported).outcome).toEqual({ status: 'refused', code: 'another-match' });
});

it('answers a repeated opening with the court’s list, also when a player is away', () => {
    const { list } = open(court, COURT_MATCH_ID).write!;
    expect(open(withoutBen(court), COURT_MATCH_ID, list)).toMatchObject({ outcome: { status: 'opened' }, write: null });
});

it('leaves the list id and the missing players of any other room to its players', () => {
    expect(open({ ...withoutBen(ordinary), group: { ...ordinary.group, maxMembers: 2 } }, 'any-list').outcome).toMatchObject({
        status: 'opened',
        list: { listId: 'any-list', seats: [{ seat: 1, principalId: 'ada' }] }
    });
});

it('opens a list for an asked number of seats only while exactly so many players are present', () => {
    const openFor = (snapshot: GroupSnapshot, seatCount: number) =>
        computeRoomMoveListChange(
            { snapshot, nowEpochMs: 2, list: null, hidden: null },
            { roomRef: snapshot.group, principalId: 'ada', sessionId: 'ada' },
            decodeRoomMoveListChange({ action: 'open', listId: 'any-list', rulesId: 'rules@1', seatCount })
        ).outcome;
    expect(openFor(ordinary, 2)).toMatchObject({ status: 'opened', list: { seats: [{ seat: 1 }, { seat: 2 }] } });
    expect(openFor(withoutBen(ordinary), 2)).toEqual({ status: 'refused', code: 'players-missing' });
    expect(openFor(ordinary, 1)).toEqual({ status: 'refused', code: 'too-many-players' });
    expect(() => openFor(ordinary, 0)).toThrow();
});
