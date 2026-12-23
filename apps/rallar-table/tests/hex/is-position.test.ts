import { expect, it } from 'vitest';

import { hex } from '../../src/hex/hex.ts';
import { isAction, isPosition } from '../../src/hex/is-position.ts';
import { TableAuthority } from '../../src/online/table-authority.ts';
import { isTableSnapshot } from '../../src/online/table-protocol.ts';

it('recognizes only board indices and the opening swap on the wire', () => {
    expect([0, 120, 'swap'].every(isAction)).toBe(true);
    expect([-1, 121, 1.5, null, 'D6', 'pass', {}].some(isAction)).toBe(false);
});

it('replays a lost swap acknowledgement without moving the players or accepting a second turn', () => {
    const host = { principalId: 'host', sessionId: 'red', generationId: 'a' };
    const guest = { principalId: 'guest', sessionId: 'blue', generationId: 'b' };
    const participants = [host, guest];
    const director = new TableAuthority({ rules: hex, owner: host.principalId, epoch: 1, newId: () => 'table' });
    const start = { game: 'hex', version: 1, matchId: 'table', revision: 0 };
    director.decide(host, { ...start, id: 'host', kind: 'ready' }, participants);
    director.decide(guest, { ...start, id: 'guest', kind: 'ready' }, participants);
    const red = director.decide(host, { ...start, id: 'open', kind: 'turn', action: 58 }, participants);
    const swap = { ...start, revision: 1, id: 'swap', kind: 'turn', action: 'swap' } as const;
    director.decide(guest, swap, participants);
    const recovered = director.decide(guest, swap, participants);
    expect(recovered.acknowledgements).toContainEqual(expect.objectContaining({ id: 'swap', accepted: true }));
    expect(recovered.seats).toEqual(participants);
    expect(recovered.match.revision).toBe(2);
    expect(isTableSnapshot(recovered, hex, isPosition)).toBe(true);
    const inflated = { ...recovered, match: { ...recovered.match, revision: 55 } };
    expect(isTableSnapshot(inflated, hex, isPosition)).toBe(false);
    const { history, position } = recovered.match;
    expect(history).toEqual(['D6', 'Swap D6 → F4']);
    expect(isPosition(position, red.match.history)).toBe(false);
    expect(isPosition(position, ['D6', 'Swap D6 → D6'])).toBe(false);
    expect(isPosition({ ...position, board: position.board.slice(1) }, history)).toBe(false);
    expect(isPosition({ ...position, last: 58 }, history)).toBe(false);
    expect(isPosition({ ...position, side: 1 }, history)).toBe(false);
    expect(isPosition({ ...position, result: { winner: 1, reason: 'Connected' } }, history)).toBe(false);
});
