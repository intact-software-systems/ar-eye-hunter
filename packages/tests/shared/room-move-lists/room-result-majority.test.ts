import { beforeEach, describe, expect, it } from 'vitest';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { computeRoomMoveListChange } from '@shared/api/room-move-lists/compute-room-move-list-change.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { toRoomMoveList, type RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';

import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';

const ROOM = { applicationId: 'app', workspaceId: 'default', groupId: 'room' };
const PLAYERS = ['ada', 'ben', 'cy', 'dot', 'eli', 'fay'];

let list: RoomMoveListRecord | null;

beforeEach(() => list = null);

function change(principalId: string, requested: RoomMoveListChange): RoomMoveListChange.Outcome {
    const snapshot = createGroupSnapshotFixture({ ...ROOM, sessionIds: PLAYERS });
    const { outcome, write } = computeRoomMoveListChange(
        { snapshot, nowEpochMs: 2, list, hidden: null },
        { roomRef: ROOM, principalId, sessionId: principalId },
        requested
    );
    list = write?.list ?? list;
    return outcome;
}

const open = (listId: string) => change('ada', { action: 'open', listId, rulesId: 'rules@1' });
const append = (name: string, expectedNumber: number) => change(name, { action: 'append', listId: 'first', expectedNumber, value: 'a move' });
const report = (name: string, lastNumber: number, value: ApiJsonValue = 'ada won') => change(name, { action: 'report', listId: 'first', lastNumber, value });

/** Each player reports the same on the list's last move. */
function reportAll(names: readonly string[], lastNumber: number) {
    return names.map((name) => {
        const outcome = report(name, lastNumber);
        return outcome.status === 'reported' ? outcome.result.status : outcome;
    });
}

describe('the result of a list with six seats', () => {
    beforeEach(() => {
        open('first');
        append('ada', 1);
    });

    it('is agreed once four seats reported the same, and not with three', () => {
        expect(reportAll(PLAYERS.slice(0, 4), 1)).toEqual(['unconfirmed', 'unconfirmed', 'unconfirmed', 'agreed']);
        expect(append('fay', 2)).toEqual({ status: 'refused', code: 'result-final' });
    });

    it('is disputed by one different report before that, whatever the others report later', () => {
        reportAll(['ada', 'ben', 'cy'], 1);
        expect(report('dot', 1, 'dot won')).toMatchObject({ result: { status: 'disputed' } });
        expect(reportAll(['eli', 'fay'], 1)).toEqual(['disputed', 'disputed']);
        expect(append('fay', 2).status).toBe('appended');
    });

    it('stays as it is once agreed: a later equal report joins it, a different one is refused', () => {
        reportAll(PLAYERS.slice(0, 4), 1);
        const agreed = list;
        expect(report('eli', 1, 'eli won')).toEqual({ status: 'refused', code: 'result-final' });
        expect(report('ada', 1, 'ben won')).toEqual({ status: 'refused', code: 'already-reported' });
        expect(list).toBe(agreed);
        expect(reportAll(['eli', 'fay'], 1)).toEqual(['agreed', 'agreed']);
        expect(toRoomMoveList(list!).result).toMatchObject({ status: 'agreed', reports: { length: 6 } });
    });

    it('comes either before or after a move that was under way, never both', () => {
        reportAll(['ada', 'ben', 'cy'], 1);
        const undecided = list;
        expect(append('fay', 2).status).toBe('appended');
        expect(report('dot', 1)).toEqual({ status: 'refused', code: 'number-conflict' });
        expect(toRoomMoveList(list!)).toMatchObject({ lastNumber: 2, result: null });

        list = undecided;
        expect(report('dot', 1)).toMatchObject({ result: { status: 'agreed' } });
        expect(append('fay', 2)).toEqual({ status: 'refused', code: 'result-final' });
        expect(toRoomMoveList(list!)).toMatchObject({ lastNumber: 1, result: { status: 'agreed', lastNumber: 1 } });
    });

    it('lets another list replace this one as before, after one report', () => {
        expect(open('second')).toEqual({ status: 'refused', code: 'list-in-use' });
        report('ada', 1);
        expect(open('second').status).toBe('opened');
    });
});
