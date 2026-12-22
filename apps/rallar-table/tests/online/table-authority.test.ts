import { expect, it } from 'vitest';

import { TableAuthority } from '../../src/online/table-authority.ts';
import type { TableIntent, TableParticipant } from '../../src/online/table-protocol.ts';
import { placement } from '../placement.ts';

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
    expect(send(guest, { ...command, revision: 1, id: 'resign', kind: 'resign' }).match.result?.winner).toBe(0);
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
