import { expect, it } from 'vitest';

import { computeTemporaryGameDeadline } from '@shared-server/game/temporary-game-deadline.ts';
import type { TemporaryGameTurn } from '@shared-server/game/temporary-game.ts';
import { encodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';

import {
    decodeBeaconView,
    isPublicBeaconView,
    receivedBeaconAction
} from '../../../apps/rallar-party/beacon-protocol.ts';
import { beaconGame } from '../../../apps/rallar-party/server/beacon-game.ts';
import type { BeaconState } from '../../../apps/rallar-party/server/beacon-state.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const room = { applicationId: 'rallar-party-beacon', workspaceId: 'default', groupId: 'race' };
const fixture = createGroupSnapshotFixture({ ...room, sessionIds: ['host', 'guest', 'late', 'new', 'e', 'f', 'viewer'] });
const snapshot = {
    ...fixture,
    group: { ...fixture.group, displayName: 'Beacon Dash · en', expiresAtEpochMs: 300000 },
    members: fixture.members.map((member) => member.principalId === 'viewer' ? { ...member, role: 'spectator' as const } : member),
    activeSessions: fixture.activeSessions.map((row) => ({ ...row, expiresAtEpochMs: 300000 }))
};

function present(...ids: string[]) {
    return { ...snapshot, activeSessions: snapshot.activeSessions.filter((row) => ids.includes(row.sessionId)) };
}

const lobby: TemporaryGameTurn<BeaconState> = { snapshot: present('host', 'guest', 'viewer'), sessionId: 'host', state: null, revision: 0, now: 100 };
const setup = { course: 'en', pack: 'coast-1', matchId: null, position: 0 };
const ready = { ...setup, kind: 'ready' };
const start = { ...setup, kind: 'start' };
const facts = { matchId: 'race-1', seed: 'dawn' };
const occurrence = { ...setup, matchId: 'race-1', position: 1 };

function begin(turn: TemporaryGameTurn<BeaconState>) {
    let state = turn.state;
    for (const { sessionId } of turn.snapshot.activeSessions) {
        if (sessionId !== 'viewer') {
            state = beaconGame.compute({ ...turn, state, sessionId }, ready, null).right!;
        }
    }
    return beaconGame.compute({ ...turn, state }, start, facts).right!;
}

function view(turn: TemporaryGameTurn<BeaconState>) {
    return decodeBeaconView(encodeJsonWireValue(beaconGame.view(turn)));
}

it('requires fresh confirmation of the same course by every player, then opens after the countdown', () => {
    expect(view(lobby)).toMatchObject({ host: true, course: 'en', ready: false, canStart: false, round: null });
    for (const action of [{ ...ready, course: 'nb' }, { ...ready, pack: 'old' }, start]) {
        expect(beaconGame.compute(lobby, action, facts).left).toBeDefined();
    }
    const host = beaconGame.compute(lobby, ready, null).right!;
    const saved = beaconGame.decode(encodeJsonWireValue(host), room);
    expect(view({ ...lobby, state: saved })).toMatchObject({ ready: true, canStart: false });
    const state = beaconGame.compute({ ...lobby, state: saved, sessionId: 'guest' }, ready, null).right!;
    const confirmed = { ...lobby, state };
    expect(view(confirmed).canStart).toBe(true);
    const members = snapshot.members.map((member) => ({ ...member, updated: { ...member.updated, atEpochMs: 100 } }));
    expect(beaconGame.compute({ ...confirmed, snapshot: { ...lobby.snapshot, members } }, start, facts).left).toBeDefined();
    expect(beaconGame.compute({ ...confirmed, sessionId: 'guest' }, start, facts).left).toBeDefined();
    const race = beaconGame.compute(confirmed, start, facts).right!;
    expect(view({ ...lobby, state: race, now: 3099 }).round).toMatchObject({ opens: 3100, closes: 23100, words: [] });
    expect(beaconGame.clock!.deadline(race)).toMatchObject({ due: 23100 });
});

it('confirms contiguous words atomically per seat, survives restart, and settles ties at cutoff', () => {
    const state = begin(lobby);
    const turn = { ...lobby, state, now: 3100 };
    const words = view(turn).round!.words.slice(0, 2).map((word) => word.target);
    const action = { ...occurrence, kind: 'words', index: 0, words };
    expect(beaconGame.acceptConcurrent!(action)).toBe(true);
    for (const now of [3099, 23100, 24000]) {
        expect(beaconGame.compute({ ...turn, now }, action, null).left).toBeDefined();
    }
    for (
        const change of [
            { index: 1 },
            { index: -1 },
            { words: [] },
            { words: [words[0], 'wrong'] },
            { words: [...words, ...words, ...words] },
            { sessionId: 'guest' },
            { pack: 'old' },
            { course: 'nb' },
            { matchId: 'old' },
            { position: 2 }
        ]
    ) {
        expect(beaconGame.compute(turn, encodeJsonWireValue({ ...action, ...change }), null).left).toBeDefined();
    }
    const first = beaconGame.compute(turn, action, null).right!;
    const restored = { ...turn, state: beaconGame.decode(encodeJsonWireValue(first), room) };
    expect(view(restored).round).toMatchObject({ confirmed: 2, closes: 23100, standings: [] });
    expect(receivedBeaconAction(view(restored), action)).toBe(true);
    expect(beaconGame.compute(restored, action, null).left).toBeDefined();
    const other = { ...restored, sessionId: 'guest', now: 23099 };
    expect(receivedBeaconAction(view(other), action)).toBe(false);
    const both = beaconGame.compute(other, action, null).right!;
    const closed = beaconGame.clock!.close(both, turn.snapshot)!;
    expect(beaconGame.clock!.deadline(closed)).toBeNull();
    expect(beaconGame.clock!.close(closed, turn.snapshot)).toBeNull();
    const points = words.join('').length;
    expect(view({ ...turn, state: closed, now: 24000 }).round!.standings).toMatchObject([{ rank: 1, points, heatPoints: points }, {
        rank: 1,
        points,
        heatPoints: points
    }]);
    expect(() => beaconGame.decode(encodeJsonWireValue({ ...closed, pack: 'unknown' }), room)).toThrow();
    expect(() => beaconGame.decode(encodeJsonWireValue(closed), { ...room, groupId: 'foreign' })).toThrow();
});

it('keeps private watchers read-only, hides the race from late arrivals, and publishes only aggregate progress', () => {
    const state = begin(lobby);
    const turn = { ...lobby, state, now: 3100 };
    const [first, second] = view(turn).round!.words;
    const action = { ...occurrence, kind: 'words', index: 0, words: [first.target] };
    const started = beaconGame.compute(turn, action, null).right!;
    const running = { ...turn, state: started };
    const observer = { ...running, sessionId: 'viewer' };
    const watch = view(observer);
    expect(watch).toMatchObject({ spectator: true, host: false, ready: false, roster: [], round: { closes: 23100, words: [], confirmed: 0 } });
    expect(watch.round!.progress.map((row) => row.count)).toEqual([0, 1]);
    expect(JSON.stringify(watch)).not.toMatch(/race-1|sessionId|principalId|dawn/);
    expect(beaconGame.compute(observer, action, null).left).toBeDefined();
    const late = { ...running, snapshot, sessionId: 'late' };
    expect(view(late)).toMatchObject({ waiting: true, round: null, host: false });
    expect(beaconGame.compute(late, action, null).left).toBeDefined();
    const publication = beaconGame.publication!(running)!.view;
    expect(publication).toEqual({ course: 'en', position: 1, opens: 3100, closes: 23100, closed: false, target: second.display, completed: 1 });
    expect(isPublicBeaconView(publication)).toBe(true);
    expect(isPublicBeaconView({ ...publication, sessionId: 'host' })).toBe(false);
    expect(beaconGame.publication!({ ...turn, now: 100 })!.view).toMatchObject({ target: '' });
    expect(beaconGame.publication!({ ...turn, now: 23100 })!.view).toMatchObject({ target: '' });
});

it('hands control to a remaining participant and starts fresh after the original roster leaves', () => {
    const state = begin(lobby);
    const away = { ...lobby, snapshot: present('guest', 'late', 'new'), sessionId: 'guest', now: 23100, state };
    const advance = { kind: 'advance', ...occurrence };
    const closed = beaconGame.clock!.close(state, away.snapshot)!;
    const next = beaconGame.compute({ ...away, state: closed }, advance, null).right!;
    expect(view({ ...away, state: next })).toMatchObject({ host: true, round: { position: 2, opens: 26100, closes: 46100 } });
    expect(beaconGame.compute({ ...away, state: next }, advance, null).left).toBeDefined();
    const abandoned = { ...away, snapshot: present('late', 'new'), sessionId: 'new' };
    expect(view(abandoned).waiting).toBe(true);
    expect(view({ ...abandoned, state: closed })).toMatchObject({ host: true, waiting: false, round: null, ready: false });
    expect(beaconGame.compute({ ...abandoned, state: closed }, advance, null).left).toBeDefined();
    expect(begin({ ...abandoned, state: closed })).toMatchObject({ position: 1, started: 23100 });
});

function finish(turn: TemporaryGameTurn<BeaconState>) {
    let state = begin(turn);
    for (const position of [1, 2, 3, 4, 5]) {
        const now = 100 + position * 23000;
        const closed = beaconGame.clock!.close(state, turn.snapshot)!;
        state = beaconGame.decode(encodeJsonWireValue(closed), room);
        if (position < 5) {
            const advance = { ...setup, kind: 'advance', position, matchId: state.matchId };
            state = beaconGame.compute({ ...turn, state, now }, advance, null).right!;
        }
    }
    return state;
}

it('preserves all-zero draws and requires fresh confirmation for a rematch with replacement players', () => {
    const state = finish(lobby);
    const final = { ...lobby, state, now: 115100 };
    expect(view(final).round).toMatchObject({ final: true, standings: [{ points: 0, rank: 1 }, { points: 0, rank: 1 }] });
    expect(beaconGame.publication!(final)).toBeNull();
    const replaced = { ...final, snapshot: present('host', 'late') };
    const invite = { matchId: 'race-1', position: 5 };
    expect(view({ ...replaced, sessionId: 'late' })).toMatchObject({ round: null, waiting: true, invitation: invite });
    const ack = { ...ready, ...invite };
    const first = beaconGame.compute(replaced, ack, null).right!;
    expect(view({ ...replaced, state: first })).toMatchObject({ ready: true, canStart: false });
    const confirmed = beaconGame.compute({ ...replaced, state: first, sessionId: 'late' }, ack, null).right!;
    const saved = beaconGame.decode(encodeJsonWireValue(confirmed), room);
    expect(view({ ...replaced, state: saved }).canStart).toBe(true);
    const rematch = beaconGame.compute({ ...replaced, state: saved }, { ...start, ...invite }, { matchId: 'race-2', seed: 'night' }).right!;
    const next = { ...replaced, state: rematch };
    expect(view(next)).toMatchObject({ ready: false, round: { matchId: 'race-2', position: 1, confirmed: 0, standings: [] } });
    expect(beaconGame.compute(next, ack, null).left).toBeDefined();
    expect(() => beaconGame.decode(encodeJsonWireValue({ ...state, result: null }), room)).toThrow();
});

const destination = {
    lobby: { applicationId: 'rallar-game-night', workspaceId: 'default', groupId: 'evening' },
    room,
    activity: 'beacon-dash-en',
    courtId: 'pier',
    occurrence: 3,
    matchId: 'assigned',
    returnUrl: 'https://night.example/'
};
const eventRoom = { destination, lobbyGroupId: 'evening', organizerPlaying: false, guestHosted: true as const, emptyReturnWindowMs: 30000 };

it.each([2, 3, 4, 5, 6])('binds the tied result to the %i players who opened Party on a six-seat court', (count) => {
    const fixture = createGroupSnapshotFixture({ ...room, sessionIds: ['organizer', 'a', 'b', 'c', 'd', 'e', 'f'] });
    const group = { ...fixture.group, eventRoom, maxMembers: 6, expiresAtEpochMs: 300000 };
    const activeSessions = fixture.activeSessions.slice(1, count + 1).map((row) => ({
        ...row,
        sessionId: 'seat-' + row.principalId,
        expiresAtEpochMs: 300000
    }));
    const court = { ...lobby, sessionId: 'seat-a', snapshot: { ...fixture, group, activeSessions } };
    const oneReady = beaconGame.compute(court, ready, null).right!;
    expect(view({ ...court, state: oneReady }).canStart).toBe(false);
    const state = begin(court);
    expect(state).toMatchObject({ matchId: 'assigned', courtOccurrence: 3 });
    expect(beaconGame.publication!({ ...court, state, now: 3100 })).toBeNull();
    const stale = {
        ...court,
        state,
        snapshot: { ...court.snapshot, group: { ...group, eventRoom: { ...eventRoom, destination: { ...destination, occurrence: 4 } } } }
    };
    expect(() => view(stale)).toThrow();
    expect(beaconGame.clock!.close(state, stale.snapshot)).toBeNull();
    const complete = finish(court);
    const result = { ...court, state: complete, now: 115100 };
    expect(complete).toMatchObject({
        rematch: null,
        result: {
            matchId: 'assigned',
            protocol: 'beacon-dash-v1',
            authority: { id: 'beacon-dash', epoch: 1, kind: 'server' },
            roomRef: room,
            trust: 'server-validated',
            finishedAtEpochMs: 115100,
            standings: activeSessions.map(({ sessionId, principalId }) => ({
                participantId: sessionId,
                principalId,
                sessionIds: [sessionId],
                rank: 1,
                tieGroup: 1
            }))
        }
    });
    expect(view(result)).toMatchObject({ court: true, canStart: false, round: { final: true } });
    expect(beaconGame.compute(result, { ...ready, matchId: 'assigned', position: 5 }, null).left).toBeDefined();
});

it('does not reassign an active racer’s seat label to someone waiting for a later race', () => {
    const state = begin(lobby);
    const arrived = { ...lobby, state, snapshot: present('guest', 'host', 'e'), now: 3100 };
    const initial = view({ ...lobby, state, now: 3100 });
    expect(view(arrived).alias).toBe(initial.alias);
    expect(view(arrived).roster).toEqual(initial.roster);
    expect(view({ ...arrived, sessionId: 'e' })).toMatchObject({ waiting: true, alias: null });
});

it('waits for a second player and keeps late arrivals out of the current Game Night match', () => {
    const group = { ...snapshot.group, ownerPrincipalId: 'organizer', eventRoom, maxMembers: 6 };
    const court = { ...lobby, snapshot: { ...present('guest', 'late'), group }, sessionId: 'guest' };
    expect(begin({ ...court, snapshot: { ...present('guest'), group } })).toBeUndefined();
    const state = begin(court);
    const arrived = { ...court, state, sessionId: 'new', snapshot: { ...present('guest', 'late', 'new'), group } };
    expect(view(arrived)).toMatchObject({ waiting: true, round: null, canStart: false });
    const closed = beaconGame.clock!.close(state, arrived.snapshot)!;
    const advance = { ...occurrence, kind: 'advance', matchId: 'assigned' };
    const next = { ...arrived, now: 23100, state: closed };
    expect(beaconGame.compute(next, advance, null).left).toBeDefined();
    expect(beaconGame.compute({ ...next, sessionId: 'late' }, advance, null).right).toMatchObject({ position: 2 });
});

it('addresses the persisted heat timer to the registered deadline topic', () => {
    const deadline = beaconGame.clock!.deadline(begin(lobby))!;
    const { applicationId } = beaconGame.binding;
    const signal = computeTemporaryGameDeadline({ applicationId, deadline, traceId: 'clock', now: lobby.now });
    expect(signal.entry.key.topicId).toEqual('app:' + applicationId + ':deadline');
});

// Active coast-1 races must recover the same sequence after a server update.
it.each([
    { course: 'en', seed: '2055', words: ['BAY', 'sail'], points: 7 },
    { course: 'nb', seed: '8', words: ['BØLGE'], points: 5 },
    { course: 'ja-romaji', seed: '156', words: ['sima'], points: 5 },
    { course: 'ja-kana', seed: '61', words: ['ｼﾏ'], points: 2 }
])('recovers canonical $course points from the saved coast-1 course', ({ course, seed, words, points }) => {
    const group = { ...snapshot.group, displayName: 'Beacon Dash · ' + course };
    const turn = { ...lobby, snapshot: { ...lobby.snapshot, group } };
    const first = beaconGame.compute(turn, { ...ready, course }, null).right!;
    const second = beaconGame.compute({ ...turn, state: first, sessionId: 'guest' }, { ...ready, course }, null).right!;
    const race = beaconGame.compute({ ...turn, state: second }, { ...start, course }, { ...facts, seed }).right!;
    const action = { ...occurrence, course, kind: 'words', index: 0, words };
    const submitted = beaconGame.compute({ ...turn, state: race, now: 3100 }, action, null).right!;
    const recovered = beaconGame.decode(encodeJsonWireValue(submitted), room);
    const state = beaconGame.clock!.close(recovered, turn.snapshot)!;
    const revealed = view({ ...turn, state, now: 23100 }).round!;
    expect(revealed.standings).toMatchObject([{ rank: 1, heatPoints: points, points }, { rank: 2, points: 0 }]);
});

it('keeps a keyboard-ready seat label when other players join and leave before the start', () => {
    const alone = { ...lobby, snapshot: present('host') };
    const alias = view(alone).alias;
    const state = beaconGame.compute(alone, ready, null).right!;
    expect(view({ ...lobby, state })).toMatchObject({ alias, ready: true });
    const more = { ...lobby, state, snapshot: present('host', 'guest', 'e') };
    expect(view(more).alias).toBe(alias);
    expect(view({ ...more, state: begin(more) }).alias).toBe(alias);
});

it('keeps the returning player’s label and identifies the correct ready seat after a replacement', () => {
    const state = finish(lobby);
    const previous = { ...lobby, state, now: 115100 };
    const alias = view(previous).alias;
    const next = { ...previous, snapshot: present('host', 'late') };
    const invite = { matchId: 'race-1', position: 5 };
    const ack = { ...ready, ...invite };
    const first = beaconGame.compute(next, ack, null).right!;
    expect(view({ ...next, state: first }).roster.filter((seat) => seat.ready)).toEqual([{ alias, ready: true }]);
    const confirmed = beaconGame.compute({ ...next, state: first, sessionId: 'late' }, ack, null).right!;
    const rematch = beaconGame.compute({ ...next, state: confirmed }, { ...start, ...invite }, { matchId: 'race-2', seed: 'night' }).right!;
    expect(view({ ...next, state: rematch }).alias).toBe(alias);
});

it('keeps a host label when a guest arrives before either keyboard is ready', () => {
    expect(view(lobby).alias).toBe(view({ ...lobby, snapshot: present('host') }).alias);
});

it('keeps each reserved seat distinct when an original player returns to a rematch', () => {
    const state = finish(lobby);
    const next = { ...lobby, state, now: 115100, snapshot: present('host', 'late'), sessionId: 'late' };
    const ack = { ...ready, matchId: 'race-1', position: 5 };
    const first = beaconGame.compute(next, ack, null).right!;
    const saved = beaconGame.decode(encodeJsonWireValue(first), room);
    const before = view({ ...next, state: saved }).roster.find((seat) => seat.ready);
    const roster = view({ ...next, state: saved, snapshot: present('host', 'guest', 'late') }).roster;
    expect(new Set(roster.map((seat) => seat.alias)).size).toBe(3);
    expect(roster.find((seat) => seat.ready)).toEqual(before);
});

it('rejects duplicated and unrecognized seat labels when restoring a lobby or race', () => {
    const waiting = beaconGame.compute(lobby, ready, null).right!;
    const racing = begin(lobby);
    if (waiting.matchId !== null || racing.matchId === null) {
        throw new Error('Expected a lobby and a race');
    }
    for (const alias of [waiting.labels[0].alias, 'Unknown']) {
        const labels = [waiting.labels[0], { ...waiting.labels[1], alias }];
        const players = [racing.players[0], { ...racing.players[1], alias }];
        expect(() => beaconGame.decode(encodeJsonWireValue({ ...waiting, labels }), room)).toThrow();
        expect(() => beaconGame.decode(encodeJsonWireValue({ ...racing, players }), room)).toThrow();
    }
});
