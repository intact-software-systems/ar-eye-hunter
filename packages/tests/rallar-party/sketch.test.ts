import { encodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { expect, it } from 'vitest';
import { sketchGame as game } from '../../../apps/rallar-party/server/sketch-game.ts';
import { decodeSketchView, sketchScope } from '../../../apps/rallar-party/sketch.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const room = { ...sketchScope, groupId: 'friends' };
const base = createGroupSnapshotFixture({ ...room, sessionIds: ['artist', 'guest', 'tv'] });
const snapshot = {
    ...base,
    members: base.members.map((member) => member.principalId === 'tv' ? { ...member, role: 'spectator' as const } : member),
    activeSessions: base.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: 300000 }))
};
const turn = { snapshot, sessionId: 'artist', state: null, now: 100, revision: 0 };
const start = { kind: 'start' };
const drawing = { kind: 'share', pixels: '1'.repeat(12) + '0'.repeat(132) };
const answer = { kind: 'guess', word: 'boat' };

function begin() {
    return game.compute(turn, start, 'boat').right!;
}

it('limits each action to the right active seat and phase', () => {
    expect(game.publication).toBeUndefined();
    expect(game.compute({ ...turn, sessionId: 'guest' }, start, 'boat').left).toBeTruthy();
    expect(game.compute({ ...turn, snapshot: { ...snapshot, activeSessions: snapshot.activeSessions.slice(0, 1) } }, start, 'boat').left).toBeTruthy();
    const active = { ...turn, state: begin() };
    for (const action of [start, { ...drawing, pixels: '1' }, { ...drawing, pixels: '0'.repeat(144) }, { ...drawing, prompt: 'cat' }, answer]) {
        expect(game.compute(active, action, null).left).toBeTruthy();
    }
    for (const sessionId of ['guest', 'tv']) {
        expect(game.compute({ ...active, sessionId }, drawing, null).left).toBeTruthy();
        expect(game.compute({ ...active, sessionId }, answer, null).left).toBeTruthy();
    }
    const shared = game.compute(active, drawing, null).right!;
    expect(game.compute({ ...turn, state: shared, sessionId: 'tv' }, answer, null).left).toBeTruthy();
    expect(game.compute({ ...turn, state: shared, sessionId: 'artist' }, answer, null).left).toBeTruthy();
    expect(game.compute({ ...turn, state: shared, sessionId: 'guest', now: shared.round.closes - 1 }, answer, null).right?.round.outcome).toBe('solved');
    expect(game.compute({ ...turn, state: shared, sessionId: 'guest', now: shared.round.closes }, answer, null).left).toBeTruthy();
    const changed = { ...snapshot, members: snapshot.members.map((m) => ({ ...m, updated: { ...m.updated, atEpochMs: 10 } })) };
    expect(game.compute({ ...active, snapshot: changed }, drawing, null).left).toBeTruthy();
});

it('recovers the board and scores once without ever giving the watcher a word or a seat identity', () => {
    const first = begin();
    const shared = game.compute({ ...turn, state: first }, drawing, null).right!;
    const saved = game.decode(encodeJsonWireValue(shared), room);
    expect(saved).toEqual(shared);
    expect(() => game.decode(encodeJsonWireValue(shared), { ...room, groupId: 'elsewhere' })).toThrow();
    expect(() => game.decode(encodeJsonWireValue({ ...shared, round: { ...shared.round, pixels: 'bad' } }), room)).toThrow();
    const guest = { ...turn, state: saved, sessionId: 'guest' };
    const miss = game.compute(guest, { ...answer, word: 'train' }, null).right!;
    const win = game.compute({ ...guest, state: miss }, answer, null).right!;
    expect(game.compute({ ...guest, state: win }, answer, null).left).toBeTruthy();
    expect(game.clock!.deadline(win)).toBeNull();
    expect(game.clock!.deadline(first)).toEqual(game.clock!.deadline(shared));
    const timeout = game.clock!.close(shared, snapshot)!;
    expect(game.view({ ...guest, state: timeout })).toMatchObject({ round: { outcome: 'timeout' }, prompt: 'boat' });
    expect(game.view({ ...guest, state: win })).toMatchObject({ round: { outcome: 'solved' }, prompt: 'boat' });
    expect(game.view({ ...turn, state: first })).toMatchObject({ prompt: 'boat' });
    for (const state of [first, shared, miss, win, timeout]) {
        for (const sessionId of ['artist', 'guest', 'tv']) {
            const wire = encodeJsonWireValue(game.view({ ...turn, state, sessionId }));
            expect(decodeSketchView(wire)).toEqual(wire);
            expect(JSON.stringify(wire)).not.toMatch(/train|sessionId|participant|friends/);
            if (sessionId === 'tv' || sessionId === 'guest' && state !== win && state !== timeout) {
                expect(JSON.stringify(wire)).not.toContain('boat');
                expect(() => decodeSketchView({ ...wire as object, prompt: 'boat' })).toThrow();
            }
        }
    }
});

it('only reveals the answer to the original players after the final miss', () => {
    const shared = game.compute({ ...turn, state: begin() }, drawing, null).right!;
    const guest = { ...turn, sessionId: 'guest' };
    const wrong = { kind: 'guess', word: 'plane' };
    let state = shared;
    for (const invalid of ['', 'two words', '<script>', 'a'.repeat(25)]) {
        expect(game.compute({ ...guest, state }, { ...wrong, word: invalid }, null).left).toBeTruthy();
    }
    for (let attempts = 0; attempts < 3; attempts++) {
        expect(game.view({ ...guest, state })).toMatchObject({ prompt: null, round: { attempts } });
        state = game.compute({ ...guest, state }, wrong, null).right!;
    }
    expect(game.compute({ ...guest, state }, answer, null).left).toBeTruthy();
    expect(game.view({ ...guest, state })).toMatchObject({ prompt: 'boat', round: { outcome: 'missed' } });
    expect(game.view({ ...guest, state, sessionId: 'tv' })).toMatchObject({ prompt: null });
    const renewed = { ...snapshot, members: snapshot.members.map((m) => ({ ...m, updated: { ...m.updated, atEpochMs: 10 } })) };
    expect(game.view({ ...guest, state, snapshot: renewed })).toMatchObject({ prompt: null, round: null });
    expect(game.clock!.close(state, snapshot)).toBeNull();
});

it('rejects a drawing rebound to another room or to two seats for the same person', () => {
    const state = game.compute({ ...turn, state: begin() }, drawing, null).right!;
    const other = { ...room, groupId: 'unrelated' };
    const rebound = { ...state, groupId: other.groupId };
    expect(() => game.decode(encodeJsonWireValue(rebound), other)).toThrow(TypeError);
    const duplicate = { ...state.guesser, participationKey: state.guesser.participationKey.replace('"guest"', '"artist"') };
    expect(() => game.decode(encodeJsonWireValue({ ...state, guesser: duplicate }), room)).toThrow(TypeError);
});
