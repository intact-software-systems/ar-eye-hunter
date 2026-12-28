// @vitest-environment happy-dom
import { act } from 'react';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';
import {
    arenaMembershipSnapshot,
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    freshDirectorStatus,
    mockMatch,
    mockRallar,
    session,
    settleDirectorStateRecovery,
    waitForState
} from './arena-runtime-test-harness.ts';

import type {
    ArenaSimulationState,
    ArenaSnapshot,
    EyeAttackAccepted,
    MatchEndedAccepted,
    MatchStartedAccepted
} from '@ar-eye-hunter/arena-contracts.ts';
import { finishArenaMatchIfDue, startArenaMatch } from '@ar-eye-hunter/arena-match.ts';
import { createInitialArenaState, toArenaSnapshot, upsertPlayerPose } from '@ar-eye-hunter/simulation.ts';
import { createRallarGameEnvelope } from '@shared-web/game/mod.ts';
import type { GameRealtimeMessage, PlayerPose } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

interface DirectorPage {
    readonly directorEpoch: number;
    readonly senderId: string;
    readonly senderGenerationId: string;
}

/** The director's arena once it started a match, and what it told its players. */
interface StartedMatch {
    readonly accepted: MatchStartedAccepted;
    readonly state: ArenaSimulationState;
}

const GUEST = session.sessionId;
const DIRECTOR = 'peer-1';
const DIRECTOR_PAGE: DirectorPage = { directorEpoch: 1, senderId: DIRECTOR, senderGenerationId: 'director-page-1' };
const MATCH_DURATION_MS = 60_000;

const arena = new ArenaRuntimeTestHarness();
let nowEpochMs = 0;
beforeEach(() => {
    arena.reset();
    nowEpochMs = Date.now();
});
afterEach(async () => await arena.dispose());

describe('a match start that reaches a page without the arena', () => {
    it('shows the match, and its result once it ends', async () => {
        const started = startMatch('match', nowEpochMs);
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(started));
        expect(arena.current?.getArenaSnapshot()).toMatchObject({
            roomId: arenaRoomRef.groupId,
            revision: started.accepted.revision,
            match: started.accepted.match
        });

        const ended = endMatch(started);
        await receiveEvent(DIRECTOR_PAGE, { protocol: 'ar-eye-hunter.v1', kind: 'director-match-ended', accepted: ended });
        expect(arena.current?.getArenaSnapshot()?.match).toEqual(ended.match);
        expect(ended.match.results).toHaveLength(2);
    });

    it('shows nothing when that match is already over', async () => {
        const started = startMatch('match', nowEpochMs - MATCH_DURATION_MS);
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(started));
        expect(arena.current?.getArenaSnapshot()).toBeUndefined();
    });

    it('keeps the match it opened when an older start follows', async () => {
        const older = startMatch('older match', nowEpochMs);
        const newer = startMatch('newer match', nowEpochMs, { ...createArena(), revision: older.state.revision + 1 });
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(newer));
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(older));
        expect(arena.current?.getArenaSnapshot()?.match?.matchId).toBe('newer match');
    });

    it('shows nothing when the player has moved to another arena', async () => {
        const nameArena = observeRooms();
        await mountGuestPage();
        const leftArena = readMatchConfig();
        await nameArena('arena-2');
        expect(arena.current?.roomId).toBe('arena-2');
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(startMatch('match', nowEpochMs)), leftArena);
        expect(arena.current?.getArenaSnapshot()).toBeUndefined();
    });
});

describe('a snapshot that follows a match start on a page without the arena', () => {
    it('replaces the arena the start opened, with its players, scores and match', async () => {
        const started = startMatch('match', nowEpochMs);
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(started));

        const afterStart = toSnapshot(started.state);
        expect(afterStart.revision).toBe(arena.current?.getArenaSnapshot()?.revision);
        await receiveSnapshot(DIRECTOR_PAGE, afterStart);
        expect(arena.current?.getArenaSnapshot()).toEqual(afterStart);
        expect(afterStart.players.map((player) => player.sessionId)).toEqual([DIRECTOR, GUEST]);
    });

    it('is refused when the same director page took it before the start', async () => {
        const started = startMatch('match', nowEpochMs);
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(started));
        await receiveSnapshot(DIRECTOR_PAGE, toSnapshot(createArena()));
        expect(arena.current?.getArenaSnapshot()?.match?.matchId).toBe('match');
    });

    it('is taken whatever its revision when another page directs by then', async () => {
        const started = startMatch('match', nowEpochMs, { ...createArena(), revision: 50 });
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(started));
        await receiveSnapshot(
            { ...DIRECTOR_PAGE, directorEpoch: 2, senderGenerationId: 'director-page-2' },
            toSnapshot({ ...started.state, revision: 30 })
        );
        expect(arena.current?.getArenaSnapshot()?.revision).toBe(30);
    });
});

describe('a new director\'s offer to a page that opened its own arena at a match start', () => {
    beforeEach(() => mockMatch.sendIntent.mockResolvedValue({ status: 'sent' }));

    it('is answered with none of the room\'s arena, also once a player\'s position reached the page', async () => {
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(startMatch('match', nowEpochMs)));
        await receivePositions(DIRECTOR_PAGE, [createPlayerPoseFixture(DIRECTOR, 1, nowEpochMs)]);
        expect(arena.current?.getArenaSnapshot()?.players.map((player) => player.sessionId)).toEqual([DIRECTOR]);

        expect(await readOfferAnswer()).toBeNull();
    });

    it('is answered with the room\'s arena once a snapshot brought it', async () => {
        const started = startMatch('match', nowEpochMs);
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(started));
        await receiveSnapshot(DIRECTOR_PAGE, toSnapshot(started.state));

        expect(await readOfferAnswer()).toEqual(toSnapshot(started.state));
    });

    it('is answered with the arena once the page itself directed the room with it', async () => {
        const nameArena = observeRooms();
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(startMatch('match', nowEpochMs)));
        await directRoom(() => nameArena(arenaRoomRef.groupId));
        const opened = arena.current!.getArenaSnapshot()!;
        const directed = { ...opened, revision: opened.revision + 1 };
        await act(async () => {
            expect(arena.current?.publishArenaSnapshot(directed, opened)).toBe(true);
        });
        mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorPeerId: DIRECTOR });

        expect(await readOfferAnswer()).toEqual(directed);
    });

    it('is answered with the arena of a match the page itself started after it was in another arena', async () => {
        const nameArena = observeRooms();
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(startMatch('match', nowEpochMs)));
        await nameArena('arena-2');
        await directRoom(() => nameArena(arenaRoomRef.groupId));
        mockMatch.sendIntent.mockImplementationOnce(async (payload) => {
            await readMatchConfig().onIntent?.(
                createRallarGameEnvelope({
                    protocol: 'ar-eye-hunter.v1',
                    kind: 'intent',
                    roomRef: arenaRoomRef,
                    seq: 1,
                    directorEpoch: 1,
                    senderId: GUEST,
                    senderGenerationId: 'guest-page',
                    payload
                })
            );
            return { status: 'sent' };
        });
        await act(async () => arena.current?.startArenaMatch(MATCH_DURATION_MS));
        expect(arena.current?.getArenaSnapshot()?.match?.status).toBe('active');
        mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorPeerId: DIRECTOR });

        expect(await readOfferAnswer()).toEqual(arena.current?.getArenaSnapshot());
    });
});

describe('a page that opened its own arena at a match start and then directs the room', () => {
    it('takes a player\'s arena at the same revision, with its players and wave, and gives it to the players', async () => {
        const published: ArenaSnapshot[] = [];
        mockMatch.publishSnapshot.mockImplementation(async (snapshot: ArenaSnapshot) => {
            published.push(snapshot);
            return { status: 'sent' };
        });
        const arenaBefore = createArena();
        const started = startMatch('match', nowEpochMs, { ...arenaBefore, wave: { ...arenaBefore.wave, number: 3 } });
        const room = toSnapshot(started.state);
        const nameArena = observeRooms();
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(started));
        expect(arena.current?.getArenaSnapshot()?.revision).toBe(room.revision);

        await directRoom(() => nameArena(arenaRoomRef.groupId), room);

        expect(arena.current?.getArenaSnapshot()).toEqual(room);
        expect(published.at(-1)).toEqual(room);
    });

    it('takes a player\'s arena of the same match also when it heard of a shot that player missed', async () => {
        const started = startMatch('match', nowEpochMs);
        const room = toSnapshot(started.state);
        const nameArena = observeRooms();
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(started));
        await receiveEvent(DIRECTOR_PAGE, toShotMessage(started, room.revision + 1));
        expect(arena.current?.getArenaSnapshot()?.revision).toBe(room.revision + 1);

        await directRoom(() => nameArena(arenaRoomRef.groupId), room);

        expect(arena.current?.getArenaSnapshot()).toEqual({ ...room, revision: room.revision + 1 });
    });

    it('takes a player\'s arena after the match, with the result, also when it heard of a shot that player missed', async () => {
        const started = startMatch('match', nowEpochMs);
        const ended = endMatch(started);
        const room = toSnapshot(finishArenaMatchIfDue(started.state, started.accepted.match.endsAtEpochMs));
        const nameArena = observeRooms();
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(started));
        await receiveEvent(DIRECTOR_PAGE, { protocol: 'ar-eye-hunter.v1', kind: 'director-match-ended', accepted: ended });
        await receiveEvent(DIRECTOR_PAGE, toShotMessage(started, ended.revision + 1));

        await directRoom(() => nameArena(arenaRoomRef.groupId), room);

        expect(arena.current?.getArenaSnapshot()).toEqual({ ...room, revision: ended.revision + 1 });
    });

    it.each(['the start', 'the end'] as const)('adds its match to the arena of a player that missed %s', async (missed) => {
        const before = createArena();
        const started = startMatch('match', nowEpochMs, before);
        const ended = endMatch(started);
        const answer = toSnapshot(missed === 'the start' ? before : started.state);
        const nameArena = observeRooms();
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(started));
        if (missed === 'the end') {
            await receiveEvent(DIRECTOR_PAGE, { protocol: 'ar-eye-hunter.v1', kind: 'director-match-ended', accepted: ended });
        }

        await directRoom(() => nameArena(arenaRoomRef.groupId), answer);

        const { match, revision } = missed === 'the start' ? started.accepted : ended;
        expect(arena.current?.getArenaSnapshot()).toEqual({ ...answer, match, revision });
    });

    it('adds its match to the arena of a player that holds only the match before it', async () => {
        const earlier = startMatch('earlier match', nowEpochMs - MATCH_DURATION_MS);
        const before = finishArenaMatchIfDue(earlier.state, nowEpochMs);
        const { accepted } = startMatch('match', nowEpochMs, before);
        const nameArena = observeRooms();
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, { protocol: 'ar-eye-hunter.v1', kind: 'director-match-started', accepted });

        await directRoom(() => nameArena(arenaRoomRef.groupId), toSnapshot(before));

        expect(arena.current?.getArenaSnapshot()).toEqual({
            ...toSnapshot(before),
            match: accepted.match,
            revision: accepted.revision
        });
    });

    it('takes the later match of a player whose start it dropped', async () => {
        const older = startMatch('older match', nowEpochMs);
        const olderEndsAt = older.accepted.match.endsAtEpochMs;
        const later = startMatch('later match', olderEndsAt, finishArenaMatchIfDue(older.state, olderEndsAt));
        const nameArena = observeRooms();
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(older));
        await receiveEvent(DIRECTOR_PAGE, toShotMessage(older, later.state.revision + 1));

        await directRoom(() => nameArena(arenaRoomRef.groupId), toSnapshot(later.state));

        expect(arena.current?.getArenaSnapshot()).toEqual({ ...toSnapshot(later.state), revision: later.state.revision + 1 });
    });

    it('keeps its arena when no player holds one, and answers a later director with it', async () => {
        const nameArena = observeRooms();
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(startMatch('match', nowEpochMs)));
        await directRoom(() => nameArena(arenaRoomRef.groupId));
        const directed = arena.current?.getArenaSnapshot();
        expect(directed?.match?.matchId).toBe('match');
        mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorPeerId: DIRECTOR });

        expect(await readOfferAnswer()).toEqual(directed);
    });

    it('answers a later director with its arena also when it directed alone', async () => {
        const nameArena = observeRooms();
        await mountGuestPage();
        await receiveEvent(DIRECTOR_PAGE, toStartMessage(startMatch('match', nowEpochMs)));
        const room = arenaMembershipSnapshot();
        mockRallar.rooms.state.mockReturnValue({
            ...mockRallar.rooms.state(),
            currentRoom: { ...room, activeSessions: room.activeSessions.filter(({ sessionId }) => sessionId === GUEST) }
        });
        mockRallar.director.status.mockReturnValue(freshDirectorStatus());
        mockMatch.status.mockReturnValue({ ...mockMatch.status(), started: true, stopped: false, directorPeerId: GUEST });
        await nameArena(arenaRoomRef.groupId);
        await act(async () => void readMatchConfig().readSnapshot?.());
        mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorPeerId: DIRECTOR });

        expect((await readOfferAnswer())?.match?.matchId).toBe('match');
    });
});

/** The director's arena with both players in it. */
function createArena(): ArenaSimulationState {
    return [DIRECTOR, GUEST].reduce(
        (state, sessionId) => upsertPlayerPose(state, createPlayerPoseFixture(sessionId, 1, nowEpochMs), nowEpochMs),
        createInitialArenaState(44, nowEpochMs)
    );
}

function startMatch(matchId: string, startedAtEpochMs: number, before: ArenaSimulationState = createArena()): StartedMatch {
    const result = startArenaMatch(
        before,
        { matchId, directorSessionId: DIRECTOR, durationMs: MATCH_DURATION_MS, sentAtEpochMs: startedAtEpochMs },
        startedAtEpochMs
    );
    if (!result.accepted) {
        throw new Error(`The match start was refused: ${result.reason}`);
    }
    return { accepted: result.acceptedMatch, state: result.state };
}

function endMatch({ accepted, state }: StartedMatch): MatchEndedAccepted {
    const ended = finishArenaMatchIfDue(state, accepted.match.endsAtEpochMs);
    return { match: ended.match!, revision: ended.revision, acceptedAtEpochMs: accepted.match.endsAtEpochMs };
}

function toStartMessage({ accepted }: StartedMatch): GameRealtimeMessage {
    return { protocol: 'ar-eye-hunter.v1', kind: 'director-match-started', accepted };
}

/** An enemy's shot that missed. */
function toShotMessage({ accepted, state }: StartedMatch, revision: number): GameRealtimeMessage {
    const missed: EyeAttackAccepted = {
        cue: {
            id: 'attack',
            targetId: state.targets[0]!.id,
            targetSessionId: DIRECTOR,
            origin: [0, 1, 0],
            aimPoint: [0, 1, 1],
            damage: 1,
            range: 10,
            coneRadians: 1,
            startsAtEpochMs: nowEpochMs,
            firesAtEpochMs: nowEpochMs,
            expiresAtEpochMs: nowEpochMs + 1_000,
            revision: accepted.revision
        },
        hit: false,
        impact: [0, 1, 1],
        damage: 0,
        eliminated: false,
        revision,
        acceptedAtEpochMs: nowEpochMs
    };
    return { protocol: 'ar-eye-hunter.v1', kind: 'director-combat-tick', shots: [], hits: [], eyeHits: [missed] };
}

function toSnapshot(state: ArenaSimulationState): ArenaSnapshot {
    return toArenaSnapshot(state, arenaRoomRef.groupId, nowEpochMs);
}

/** Answers how the platform tells the page which arena its player is in. */
function observeRooms(): (roomId: string) => Promise<void> {
    const listeners = new Set<(state: ReturnType<typeof mockRallar.rooms.state>) => void>();
    mockRallar.rooms.onChange.mockImplementation((listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    });
    return async (roomId) => {
        const moved = { ...mockRallar.rooms.state(), currentRoomId: roomId, currentRoomRef: { ...arenaRoomRef, groupId: roomId } };
        mockRallar.rooms.state.mockReturnValue(moved);
        await act(async () => listeners.forEach((listener) => listener(moved)));
    };
}

async function mountGuestPage(): Promise<void> {
    mockMatch.status.mockReturnValue({ ...mockMatch.status(), localPeerId: GUEST, directorPeerId: DIRECTOR, directorIsFresh: true });
    await arena.render();
    await waitForState(() => arena.current?.connectionState === 'connected');
}

function readMatchConfig() {
    return vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)![0];
}

async function receiveSnapshot(page: DirectorPage, payload: ArenaSnapshot): Promise<void> {
    await act(async () =>
        readMatchConfig().onSnapshot!(
            createRallarGameEnvelope({ protocol: 'ar-eye-hunter.v1', kind: 'snapshot', roomRef: arenaRoomRef, seq: 1, ...page, payload })
        )
    );
}

async function receivePositions(page: DirectorPage, poses: readonly PlayerPose[]): Promise<void> {
    await act(async () =>
        readMatchConfig().onLive!(
            createRallarGameEnvelope({
                protocol: 'ar-eye-hunter.v1',
                kind: 'live',
                roomRef: arenaRoomRef,
                seq: 1,
                ...page,
                payload: { protocol: 'ar-eye-hunter.v1', kind: 'director-pose-frame', poses }
            })
        )
    );
}

/** The room named by `enter` appoints the page, which then asks the other players for the arena they hold. */
async function directRoom(enter: () => Promise<void>, answer: ArenaSnapshot | null = null): Promise<void> {
    mockRallar.director.status.mockReturnValue(freshDirectorStatus());
    mockMatch.status.mockReturnValue({ ...mockMatch.status(), started: true, stopped: false, directorPeerId: GUEST });
    await enter();
    await settleDirectorStateRecovery(answer);
}

/** The arena the page answers when a new director offers. */
async function readOfferAnswer(): Promise<ArenaSnapshot | null> {
    await receiveEvent(DIRECTOR_PAGE, { protocol: 'ar-eye-hunter.v1', kind: 'director-hand-over-offer', offerId: 'offer' });
    const answer = mockMatch.sendIntent.mock.calls.map(([intent]) => intent).find((intent) => intent.kind === 'player-hand-over-answer');
    if (answer?.kind !== 'player-hand-over-answer') {
        throw new Error('The page did not answer the offer.');
    }
    return answer.snapshot;
}

async function receiveEvent(page: DirectorPage, payload: GameRealtimeMessage, match = readMatchConfig()): Promise<void> {
    await act(async () =>
        match.onEvent!(createRallarGameEnvelope({ protocol: 'ar-eye-hunter.v1', kind: 'event', roomRef: arenaRoomRef, seq: 1, ...page, payload }))
    );
}
