import { expect, it } from 'vitest';

import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { computeRoomMoveListChange } from '@shared/api/room-move-lists/compute-room-move-list-change.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';

import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';
import { COURT_MATCH_ID, toCourtRoomSnapshot } from '../to-court-room-snapshot.ts';

const ordinary = createGroupSnapshotFixture({ applicationId: 'app', workspaceId: 'default', groupId: 'room', sessionIds: ['ada', 'ben'] });
const court = toCourtRoomSnapshot(ordinary);

function withoutBen(snapshot: GroupSnapshot): GroupSnapshot {
    return { ...snapshot, activeSessions: snapshot.activeSessions.filter(({ sessionId }) => sessionId !== 'ben') };
}

function open(snapshot: GroupSnapshot, opening: Omit<RoomMoveListChange.Open, 'action' | 'rulesId'>, list: RoomMoveListRecord | null = null) {
    return computeRoomMoveListChange(
        { snapshot, nowEpochMs: 2, list, hidden: null },
        { roomRef: snapshot.group, principalId: 'ada', sessionId: 'ada' },
        { action: 'open', rulesId: 'rules@1', ...opening }
    );
}

it('opens the list of a court’s match while every seat’s player is present', () => {
    expect(open(court, { listId: COURT_MATCH_ID }).outcome).toMatchObject({
        status: 'opened',
        list: { listId: COURT_MATCH_ID, seats: [{ seat: 1, principalId: 'ada' }, { seat: 2, principalId: 'ben' }] }
    });
    expect(open(withoutBen(court), { listId: COURT_MATCH_ID })).toEqual({ outcome: { status: 'refused', code: 'players-missing' }, write: null });
});

it('opens no other list in a court, also after the match has a result', () => {
    expect(open(court, { listId: 'another-match' }).outcome).toEqual({ status: 'refused', code: 'another-match' });
    const { list } = open(court, { listId: COURT_MATCH_ID }).write!;
    const reported = { ...list, reports: [{ seat: 1, value: 'won' }, { seat: 2, value: 'won' }] };
    expect(open(court, { listId: 'another-match' }, reported).outcome).toEqual({ status: 'refused', code: 'another-match' });
});

it('answers a repeated opening with the court’s list, also when a player is away', () => {
    const { list } = open(court, { listId: COURT_MATCH_ID }).write!;
    expect(open(withoutBen(court), { listId: COURT_MATCH_ID }, list)).toMatchObject({ outcome: { status: 'opened' }, write: null });
});

it('leaves the list id and the missing players of any other room to its players', () => {
    expect(open({ ...withoutBen(ordinary), group: { ...ordinary.group, maxMembers: 2 } }, { listId: 'any-list' }).outcome).toMatchObject({
        status: 'opened',
        list: { listId: 'any-list', seats: [{ seat: 1, principalId: 'ada' }] }
    });
});

it('opens with the number of players that the opening asks for, or not at all', () => {
    expect(open(withoutBen(ordinary), { listId: 'table', playerCount: 2 })).toEqual({
        outcome: { status: 'refused', code: 'players-missing' },
        write: null
    });
    expect(open(ordinary, { listId: 'table', playerCount: 1 }).outcome).toEqual({ status: 'refused', code: 'players-missing' });
    const opened = open(ordinary, { listId: 'table', playerCount: 2 });
    expect(opened.outcome).toMatchObject({ status: 'opened', list: { seats: [{ principalId: 'ada' }, { principalId: 'ben' }] } });
    expect(open(withoutBen(ordinary), { listId: 'table', playerCount: 2 }, opened.write!.list)).toMatchObject({
        outcome: { status: 'opened' },
        write: null
    });
});
