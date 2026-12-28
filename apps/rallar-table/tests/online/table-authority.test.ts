import { expect, it } from 'vitest';

import { TableAuthority } from '../../src/online/table-authority.ts';
import {
    isTableSnapshot,
    type TableIntent
} from '../../src/online/table-protocol.ts';
import { isAction, isPosition } from '../../src/reversi/is-position.ts';
import {
    reversi,
    squares,
    type Position
} from '../../src/reversi/reversi.ts';
import type { TableParticipant } from '../../src/table-participants.ts';
import { isPlacement, placement } from '../placement.ts';

const host = { principalId: 'host', sessionId: 'host-session', generationId: 'host-generation' };
const guest = { principalId: 'guest', sessionId: 'guest-session', generationId: 'guest-generation' };
const participants = [host, guest];

it('requires authenticated readiness, handles duplicate commands and rematches with swapped seats', () => {
    let nextId = 0;
    const authority = new TableAuthority({ rules: placement, owner: host.principalId, epoch: 3, newId: () => String(++nextId) });
    const send = (participant: TableParticipant, intent: TableIntent<number>) => authority.decide(participant, intent, participants);
    const command = { game: 'placement', version: 1, matchId: '1', revision: 0 };
    expect(send(host, { ...command, id: 'host-ready', kind: 'ready' }).phase).toBe('lobby');
    expect(send(guest, { ...command, id: 'early', kind: 'turn', action: 5 }).phase).toBe('lobby');
    expect(send(guest, { ...command, id: 'guest-ready', kind: 'ready' }).phase).toBe('active');
    expect(send(guest, { ...command, id: 'wrong-turn', kind: 'turn', action: 5 }).match.position.marks).toEqual([]);
    const first = { ...command, id: 'first', kind: 'turn', action: 5 } as const;
    expect(send(host, first).match.position.marks).toEqual([5]);
    expect(send(host, first).match.revision).toBe(1);
    expect(send(host, { ...first, id: 'stale' }).match.position.marks).toEqual([5]);
    expect(send(guest, { ...command, revision: 1, id: 'occupied', kind: 'turn', action: 5 }).match.revision).toBe(1);
    const resigned = send(guest, { ...command, revision: 1, id: 'resign', kind: 'resign' });
    expect(resigned.match.result?.winner).toBe(0);
    expect(isTableSnapshot(resigned, placement, isPlacement)).toBe(true);
    const missingResignation = { ...resigned, match: { ...resigned.match, revision: 1 } };
    expect(isTableSnapshot(missingResignation, placement, isPlacement)).toBe(false);
    expect(send(host, { ...command, revision: 2, id: 'vote-host', kind: 'rematch' }).match.id).toBe('1');
    const rematch = send(guest, { ...command, revision: 2, id: 'vote-guest', kind: 'rematch' });
    expect(rematch.match.id).toBe('2');
    expect(rematch.seats[0]?.principalId).toBe('guest');
    expect(rematch.match.position.marks).toEqual([]);
    expect(send(host, first).match.position.marks).toEqual([]);
    expect(send(guest, { ...command, matchId: '2', id: 'next-turn', kind: 'turn', action: 3 }).match.position.marks).toEqual([3]);
});

it('rejects a second active tab, then lets a reconnected session keep its authenticated principal’s seat', () => {
    let id = 0;
    const authority = new TableAuthority({ rules: placement, owner: host.principalId, epoch: 1, newId: () => String(++id) });
    const header = { game: 'placement', version: 1, matchId: '1', revision: 0, kind: 'ready' } as const;
    authority.decide(host, { ...header, id: 'host' }, participants);
    authority.decide(guest, { ...header, id: 'guest' }, participants);
    const second = { ...guest, sessionId: 'second-session', generationId: 'second-generation' };
    const denied = authority.decide(second, { ...header, id: 'second' }, [...participants, second]);
    expect(denied.seats[1]).toEqual(guest);
    expect(denied.acknowledgements.find((ack) => ack.id === 'second')?.accepted).toBe(false);
    const rebound = authority.decide(second, { ...header, id: 'rebind' }, [host, second]);
    expect(rebound.seats[1]).toEqual(second);
    expect(rebound.match.revision).toBe(0);
});

it('keeps the same seat through a forced pass and sends a verifiable final score', () => {
    const board: Record<string, 0 | 1> = { b1: 1, c1: 0, e1: 1, f1: 0, g1: 0, h1: 0 };
    for (const square of squares) {
        if (!square.endsWith('1')) {
            board[square] = 0;
        }
    }
    const rules = { ...reversi, initial: (): Position => ({ board, side: 0 }) };
    const authority = new TableAuthority({ rules, owner: host.principalId, epoch: 1, newId: () => 'game' });
    const command = { game: rules.id, version: rules.version, matchId: 'game', revision: 0 };
    authority.decide(host, { ...command, id: 'host', kind: 'ready' }, participants);
    authority.decide(guest, { ...command, id: 'guest', kind: 'ready' }, participants);
    const first = { ...command, id: 'first', kind: 'turn', action: 'a1' } as const;
    for (const mismatch of [{ version: 2 }, { matchId: 'stale' }, { game: 'checkers' }]) {
        expect(authority.decide(host, { ...first, ...mismatch, id: JSON.stringify(mismatch) }, participants).match.revision).toBe(0);
    }
    const passed = authority.decide(host, first, participants);
    expect(passed.match.position.passed).toBe(1);
    expect(authority.decide(host, first, participants).match.revision).toBe(1);
    expect(isTableSnapshot(passed, rules, isPosition)).toBe(true);
    expect(isAction(['a3', 'b4'])).toBe(false);
    const final = authority.decide(host, { ...first, revision: 1, id: 'last', action: 'd1' }, participants);
    expect(final.match.history).toEqual(['a1', 'd1']);
    expect(final.match.result?.winner).toBe(0);
    expect(isTableSnapshot(final, rules, isPosition)).toBe(true);
    expect(isTableSnapshot({ ...final, match: { ...final.match, revision: 3 } }, rules, isPosition)).toBe(false);
    expect(isTableSnapshot({ ...final, version: 2 }, rules, isPosition)).toBe(false);
    const reopened = { ...final, phase: 'active', match: { ...final.match, result: undefined } };
    expect.soft(isTableSnapshot(reopened, rules, isPosition)).toBe(false);
    for (const change of [{ winner: 1 }, { reason: 'Resignation' }]) {
        const match = { ...final.match, result: { ...final.match.result, ...change } };
        expect.soft(isTableSnapshot({ ...final, match }, rules, isPosition)).toBe(false);
    }
    expect.soft(isTableSnapshot({ ...final, match: { ...final.match, position: passed.match.position } }, rules, isPosition)).toBe(false);
});
