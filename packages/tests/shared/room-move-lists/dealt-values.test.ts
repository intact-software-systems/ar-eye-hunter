import {
    computeRoomMoveListChange,
    type ComputedRoomMoveListChange
} from '@shared/api/room-move-lists/compute-room-move-list-change.ts';
import {
    decodeRoomMoveListChange,
    decodeRoomMoveListOutcome,
    type RoomMoveListChange
} from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';
import { ROOM_MOVE_LIST_LIMITS, type RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { toRoomShare, type RoomHiddenState, type RoomSharesRecord } from '@shared/api/room-move-lists/room-shares.ts';
import { describe, expect, it } from 'vitest';

import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';

const PLAYERS = ['ada', 'ben', 'cy', 'dot'];
const snapshot = createGroupSnapshotFixture({ applicationId: 'app', workspaceId: 'default', groupId: 'room', sessionIds: [...PLAYERS, 'eve'] });
const ASKED = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
/** Ada gets h and c, Ben a and f, Cy d and b, Dot g and e. */
const SHUFFLED = ['h', 'c', 'a', 'f', 'd', 'b', 'g', 'e'];
const PASS_ONE_LEFT = { count: 1, offset: 1 };

/** A list with four seats and its shares, kept in memory as the one who runs it keeps them. */
class DealtList {
    record: RoomMoveListRecord = {
        roomRef: { applicationId: 'app', workspaceId: 'default', groupId: 'room' },
        listId: 'list-1',
        rulesId: 'rules@1',
        seats: PLAYERS.map((principalId, index) => ({ seat: index + 1, principalId })),
        openedAtEpochMs: 1,
        lastNumber: 0,
        listBytes: 0,
        reports: []
    };
    readonly shares = new Map<number, RoomSharesRecord>();

    change(principalId: string, change: RoomMoveListChange, shuffled = SHUFFLED): ComputedRoomMoveListChange {
        const deal = change.action === 'pass' ? change.deal : change.action === 'append' ? change.proof?.deal : undefined;
        return this.changeWith(principalId, change, {
            shuffled: change.action === 'deal' ? shuffled : null,
            rolled: null,
            shares: this.shares.get(deal ?? 0) ?? null
        });
    }

    changeWith(principalId: string, change: RoomMoveListChange, hidden: RoomHiddenState | null): ComputedRoomMoveListChange {
        const computed = computeRoomMoveListChange(
            { snapshot, nowEpochMs: 7, list: this.record, hidden },
            { roomRef: this.record.roomRef, principalId, sessionId: principalId },
            change
        );
        this.record = computed.write?.list ?? this.record;
        if (computed.write?.shares) {
            this.shares.set(computed.write.shares.deal, computed.write.shares);
        }
        return computed;
    }

    deal(principalId: string, pass: RoomMoveListChange.Deal['pass'] = null, values = ASKED): RoomMoveListChange.Outcome {
        return this.change(principalId, {
            action: 'deal',
            listId: 'list-1',
            expectedNumber: this.record.lastNumber + 1,
            values,
            pass
        }).outcome;
    }

    pass(principalId: string, values: readonly string[], deal = 1): RoomMoveListChange.Outcome {
        return this.change(principalId, { action: 'pass', listId: 'list-1', deal, values }).outcome;
    }

    prove(principalId: string, proof: RoomMoveListChange.Append['proof']): RoomMoveListChange.Outcome {
        return this.change(principalId, {
            action: 'append',
            listId: 'list-1',
            expectedNumber: this.record.lastNumber + 1,
            value: 'shown',
            proof
        }).outcome;
    }

    readShare(seat: number, deal = 1) {
        return toRoomShare(this.shares.get(deal)!, seat);
    }
}

function refused(code: RoomMoveListChange.Refusal) {
    return { status: 'refused', code };
}

describe('a deal', () => {
    it('gives every seat the same number of values and shows everyone only the order they were asked in', () => {
        const list = new DealtList();
        expect(list.deal('ben')).toEqual({
            status: 'appended',
            move: { number: 1, seat: 2, acceptedAtEpochMs: 7, value: null, dealt: { values: ASKED, pass: null } }
        });
        expect([1, 2, 3, 4].map((seat) => list.readShare(seat))).toEqual([
            { deal: 1, values: ['h', 'c'], passed: null },
            { deal: 1, values: ['a', 'f'], passed: null },
            { deal: 1, values: ['d', 'b'], passed: null },
            { deal: 1, values: ['g', 'e'], passed: null }
        ]);
    });

    it.each(
        [
            ['values that do not divide evenly', ASKED.slice(1), null],
            ['no values', [], null],
            ['a pass of more values than a share has', ASKED, { count: 3, offset: 1 }],
            ['a pass to the seat itself', ASKED, { count: 1, offset: 4 }]
        ] as const
    )('is refused for %s', (_name, values, pass) => {
        const list = new DealtList();
        expect(list.deal('ada', pass, [...values])).toEqual(refused('uneven-deal'));
        expect([list.record.lastNumber, list.shares.size]).toEqual([0, 0]);
    });

    it('takes one number of the list, so the second of two deals at once is refused', () => {
        const list = new DealtList();
        list.deal('ada');
        const late = { action: 'deal', listId: 'list-1', expectedNumber: 1, values: ASKED, pass: null } as const;
        expect(list.change('ben', late).outcome).toEqual(refused('number-conflict'));
    });

    it('leaves the shares of an earlier deal as they are', () => {
        const list = new DealtList();
        list.deal('ada', PASS_ONE_LEFT);
        list.pass('ada', ['c']);
        const first = list.shares.get(1);
        list.deal('ben');
        expect(list.shares.get(1)).toEqual(first);
        expect(list.readShare(1, 3)).toEqual({ deal: 3, values: ['h', 'c'], passed: null });
        expect(list.pass('ben', ['a'])).toMatchObject({ status: 'appended', move: { number: 4 } });
    });

    it('is bounded as a move is, and counts in the size of its list', () => {
        const list = new DealtList();
        const longest = 'x'.repeat(ROOM_MOVE_LIST_LIMITS.moveBytes);
        expect(list.deal('ada', null, [longest, 'b', 'c', 'd'])).toEqual(refused('move-too-large'));
        list.deal('ada');
        expect(list.record.listBytes).toBe('null'.length + JSON.stringify({ values: ASKED, pass: null }).length);
        list.record = { ...list.record, lastNumber: ROOM_MOVE_LIST_LIMITS.moves };
        expect(list.deal('ada')).toEqual(refused('move-limit'));
        list.record = { ...list.record, lastNumber: 1, listBytes: ROOM_MOVE_LIST_LIMITS.listBytes };
        expect(list.deal('ada')).toEqual(refused('list-too-large'));
    });
});

describe('a pass', () => {
    it('gives nobody anything before the last seat passed, and then each seat what it is due', () => {
        const list = new DealtList();
        list.deal('ada', PASS_ONE_LEFT);
        expect(list.pass('dot', ['e'])).toEqual({
            status: 'appended',
            move: { number: 2, seat: 4, acceptedAtEpochMs: 7, value: null, passed: { deal: 1 } }
        });
        list.pass('ben', ['a']);
        list.pass('ada', ['h']);
        expect([1, 2, 3, 4].map((seat) => list.readShare(seat))).toEqual([
            { deal: 1, values: ['h', 'c'], passed: ['h'] },
            { deal: 1, values: ['a', 'f'], passed: ['a'] },
            { deal: 1, values: ['d', 'b'], passed: null },
            { deal: 1, values: ['g', 'e'], passed: ['e'] }
        ]);
        list.pass('cy', ['d']);
        expect([1, 2, 3, 4].map((seat) => list.readShare(seat).values)).toEqual([['c', 'e'], ['f', 'h'], ['b', 'a'], ['g', 'd']]);
    });

    it('goes as many seats further as the deal says', () => {
        const list = new DealtList();
        list.deal('ada', { count: 2, offset: 3 });
        PLAYERS.forEach((player, index) => list.pass(player, list.readShare(index + 1).values));
        expect([1, 2, 3, 4].map((seat) => list.readShare(seat).values)).toEqual([['a', 'f'], ['d', 'b'], ['g', 'e'], ['h', 'c']]);
    });

    it('is refused a second time, without a deal, and when the deal has no passing', () => {
        const list = new DealtList();
        list.deal('ada', PASS_ONE_LEFT);
        list.pass('ada', ['h']);
        expect(list.pass('ada', ['c'])).toEqual(refused('pass-closed'));
        expect(list.pass('ben', ['a'], 2)).toEqual(refused('deal-unavailable'));
        list.deal('ada');
        expect(list.pass('ben', ['a'], 3)).toEqual(refused('pass-closed'));
    });

    it.each([[['d']], [['a', 'f']], [[]], [['a', 'd']]])('of %j is refused to a seat that must pass one of a and f', (values) => {
        const list = new DealtList();
        list.deal('ada', PASS_ONE_LEFT);
        expect(list.pass('ben', values)).toEqual(refused('values-not-held'));
        expect(list.readShare(2).passed).toBeNull();
    });
});

describe('a move with a proof', () => {
    it('is taken when its seat holds and lacks what it says, shows the proof and leaves the share as it is', () => {
        const list = new DealtList();
        list.deal('ada');
        const proof = { deal: 1, holds: ['a'], lacks: ['b', 'c'] };
        expect(list.prove('ben', proof)).toEqual({
            status: 'appended',
            move: { number: 2, seat: 2, acceptedAtEpochMs: 7, value: 'shown', proof }
        });
        expect(list.readShare(2).values).toEqual(['a', 'f']);
        expect(list.prove('ben', proof)).toMatchObject({ status: 'appended', move: { number: 3 } });
        expect(list.record.listBytes).toBe(
            'null'.length + JSON.stringify({ values: ASKED, pass: null }).length + 2 * ('"shown"'.length + JSON.stringify(proof).length)
        );
    });

    it('is refused when the seat holds less or more than it says, and adds nothing', () => {
        const list = new DealtList();
        list.deal('ada');
        expect(list.prove('ben', { deal: 1, holds: ['a', 'b'], lacks: [] })).toEqual(refused('values-not-held'));
        expect(list.prove('ben', { deal: 1, holds: ['a'], lacks: ['b', 'f'] })).toEqual(refused('values-held'));
        expect(list.prove('ben', { deal: 2, holds: [], lacks: [] })).toEqual(refused('deal-unavailable'));
        expect(list.record.lastNumber).toBe(1);
    });

    it('waits for the last pass and then speaks about the share after it', () => {
        const list = new DealtList();
        list.deal('ada', PASS_ONE_LEFT);
        const proof = { deal: 1, holds: ['h'], lacks: ['a'] };
        ['h', 'a', 'd'].forEach((value, index) => list.pass(PLAYERS[index], [value]));
        expect(list.prove('ben', proof)).toEqual(refused('pass-open'));
        list.pass('dot', ['e']);
        expect(list.prove('ben', proof)).toMatchObject({ status: 'appended' });
    });
});

describe('a list with dealt values', () => {
    it('keeps an ordinary move as it was', () => {
        const list = new DealtList();
        const move = { number: 1, seat: 1, acceptedAtEpochMs: 7, value: { step: 1 } };
        const computed = list.change('ada', { action: 'append', listId: 'list-1', expectedNumber: 1, value: { step: 1 } });
        expect(JSON.stringify(computed.outcome)).toBe(JSON.stringify({ status: 'appended', move }));
        expect(computed.write).toEqual({ list: { ...list.record, lastNumber: 1, listBytes: 10 }, move, shares: null });
    });

    it('takes no deal, pass or proof from a person without a seat or after an agreed result', () => {
        const list = new DealtList();
        list.deal('ada', PASS_ONE_LEFT);
        const ask = (player: string) => [list.deal(player), list.pass(player, ['h']), list.prove(player, { deal: 1, holds: [], lacks: [] })];
        expect(ask('eve')).toEqual(Array(3).fill(refused('not-seated')));
        list.record = { ...list.record, reports: PLAYERS.map((_player, index) => ({ seat: index + 1, value: 'done' })) };
        expect(ask('ada')).toEqual(Array(3).fill(refused('result-final')));
    });

    it('deals, passes and proves only where hidden values have a place', () => {
        const list = new DealtList();
        const changes: readonly RoomMoveListChange[] = [
            { action: 'deal', listId: 'list-1', expectedNumber: 1, values: ASKED, pass: null },
            { action: 'pass', listId: 'list-1', deal: 1, values: ['a'] },
            { action: 'append', listId: 'list-1', expectedNumber: 1, value: 0, proof: { deal: 1, holds: [], lacks: [] } }
        ];
        for (const change of changes) {
            expect(list.changeWith('ada', change, null)).toEqual({ outcome: refused('server-only'), write: null });
        }
    });
});

describe('the wire form of dealt values', () => {
    const deal = { action: 'deal', listId: 'list-1', expectedNumber: 1, values: ['a', 'b'], pass: PASS_ONE_LEFT };
    const pass = { action: 'pass', listId: 'list-1', deal: 1, values: ['a'] };
    const append = { action: 'append', listId: 'list-1', expectedNumber: 2, value: 0, proof: { deal: 1, holds: ['a'], lacks: [] } };

    it.each([deal, { ...deal, pass: null }, pass, append])('reads the change %j as it is', (change) => {
        expect(decodeRoomMoveListChange(change)).toEqual(change);
    });

    it.each([
        { ...deal, values: ['a', 'a'] },
        { ...deal, values: ['a', 1] },
        { ...deal, values: ['a', ''] },
        { ...deal, pass: { count: 0, offset: 1 } },
        { ...deal, pass: { count: 1, offset: 1, seat: 2 } },
        { ...deal, shuffled: ['b', 'a'] },
        { ...pass, values: ['a', 'a'] },
        { ...pass, expectedNumber: 2 },
        { ...append, proof: { deal: 1, holds: ['a'] } }
    ])('refuses the change %j', (change) => {
        expect(() => decodeRoomMoveListChange(change)).toThrow(TypeError);
    });

    it('names no value in an error about the values', () => {
        for (const change of [{ ...deal, values: ['secret', 'secret'] }, { ...pass, values: 'secret' }]) {
            expect(() => decodeRoomMoveListChange(change)).toThrow(expect.objectContaining({ message: expect.not.stringContaining('secret') }));
        }
    });

    it('reads an entry that is a deal, a pass or a move with a proof, and refuses one that is two of them', () => {
        const move: RoomMoveList.Move = { number: 1, seat: 1, acceptedAtEpochMs: 2, value: null };
        const [dealt, passed, proof] = [{ values: ['a'], pass: null }, { deal: 1 }, { deal: 1, holds: [], lacks: ['a'] }];
        for (const entry of [{ ...move, dealt }, { ...move, passed }, { ...move, proof }]) {
            expect(decodeRoomMoveListOutcome({ status: 'appended', move: entry })).toEqual({ status: 'appended', move: entry });
        }
        for (const entry of [{ ...move, dealt, passed }, { ...move, passed, proof }, { ...move, share: ['a'] }]) {
            expect(() => decodeRoomMoveListOutcome({ status: 'appended', move: entry })).toThrow(TypeError);
        }
    });
});
