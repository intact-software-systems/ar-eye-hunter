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
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    mockMatch,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

import type { ArenaSimulationState, ArenaSnapshot, PlayerHitAccepted, Vec3Tuple } from '@ar-eye-hunter/arena-contracts.ts';
import { startArenaMatch } from '@ar-eye-hunter/arena-match.ts';
import {
    createInitialArenaState,
    resolvePickupIntent,
    resolvePlayerHitIntent,
    spawnWeaponPickup,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
import { createRallarGameEnvelope } from '@shared-web/game/mod.ts';
import type { GameRealtimeMessage } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

interface DirectorPage {
    readonly directorEpoch: number;
    readonly senderId: string;
    readonly senderGenerationId: string;
}

/** What a director accepted, as its message, and the arena it then holds. */
interface Accepted {
    readonly message: GameRealtimeMessage;
    readonly state: ArenaSimulationState;
}

const GUEST = session.sessionId;
const DIRECTOR = 'peer-1';
const DIRECTOR_PAGE: DirectorPage = { directorEpoch: 1, senderId: DIRECTOR, senderGenerationId: 'director-page-1' };
const GUEST_POSITION: Vec3Tuple = [0, 1.72, 5];

const arena = new ArenaRuntimeTestHarness();
let nowEpochMs = 0;
beforeEach(() => {
    arena.reset();
    nowEpochMs = Date.now();
});
afterEach(async () => await arena.dispose());

describe('a director\'s snapshot that arrives after newer events of the same page', () => {
    it.each([
        { event: 'a hit', accept: acceptHit },
        { event: 'a pickup', accept: acceptPickup },
        { event: 'the match start', accept: acceptMatchStart }
    ])('leaves the arena $event made, and a newer one is taken', async ({ accept }) => {
        const before = createArena();
        const { message, state } = accept(before);
        await mountGuestPage();
        await receiveSnapshot(DIRECTOR_PAGE, toSnapshot(before));
        await receiveEvent(DIRECTOR_PAGE, message);
        const afterEvent = arena.current?.getArenaSnapshot();
        expect(afterEvent?.revision).toBeGreaterThan(before.revision);
        const headline = arena.current?.activeEvent;

        await receiveSnapshot(DIRECTOR_PAGE, toSnapshot(before));
        expect(arena.current?.getArenaSnapshot()).toBe(afterEvent);
        expect(arena.current?.activeEvent).toBe(headline);

        await receiveSnapshot(DIRECTOR_PAGE, toSnapshot({ ...state, revision: state.revision + 1 }));
        expect(arena.current?.getArenaSnapshot()?.revision).toBe(state.revision + 1);
    });
});

describe('a snapshot of an older arena in the middle of a match', () => {
    it.each([
        { change: 'another player directs', page: { directorEpoch: 2, senderId: 'peer-b', senderGenerationId: 'peer-page-1' } },
        { change: 'the director was appointed again', page: { ...DIRECTOR_PAGE, directorEpoch: 2 } },
        { change: 'the director reloaded its page', page: { ...DIRECTOR_PAGE, senderGenerationId: 'director-page-2' } }
    ])('is taken when $change, and later ones of that page are held in order', async ({ page }) => {
        const started = acceptMatchStart(createArena()).state;
        await mountGuestPage();
        await receiveSnapshot(DIRECTOR_PAGE, toSnapshot({ ...started, revision: 50 }));

        await receiveSnapshot(page, toSnapshot({ ...started, revision: 30 }));
        expect(arena.current?.getArenaSnapshot()?.revision).toBe(30);

        await receiveSnapshot(page, toSnapshot({ ...started, revision: 29 }));
        expect(arena.current?.getArenaSnapshot()?.revision).toBe(30);
    });
});

/** The guest in front of the director, and a weapon that lies where the guest stands. */
function createArena(): ArenaSimulationState {
    const initial = createInitialArenaState(44, nowEpochMs);
    const withPlayers = [
        { ...createPlayerPoseFixture(DIRECTOR, 1, nowEpochMs), position: [0, 1.72, 0] as Vec3Tuple },
        { ...createPlayerPoseFixture(GUEST, 1, nowEpochMs), position: GUEST_POSITION }
    ].reduce((state, pose) => upsertPlayerPose(state, pose, nowEpochMs), initial);
    const spawned = spawnWeaponPickup(withPlayers, nowEpochMs);
    return { ...spawned, pickups: spawned.pickups.map((pickup) => ({ ...pickup, position: GUEST_POSITION })) };
}

function acceptHit(before: ArenaSimulationState): Accepted {
    const result = resolvePlayerHitIntent({
        state: before,
        intent: {
            shot: {
                sessionId: DIRECTOR,
                username: DIRECTOR,
                color: '#00ffaa',
                origin: [0, 1.72, 0],
                direction: [0, 0, 1],
                weaponKind: 'pulse-rifle',
                seq: 1,
                sentAtEpochMs: nowEpochMs
            },
            targetSessionId: GUEST,
            predictedImpact: GUEST_POSITION,
            sentAtEpochMs: nowEpochMs
        },
        nowEpochMs
    });
    if (!result.accepted) {
        throw new Error(`The hit was refused: ${result.reason}`);
    }
    return { message: toCombatTick(result.acceptedHit), state: result.state };
}

function toCombatTick(hit: PlayerHitAccepted): GameRealtimeMessage {
    return { protocol: 'ar-eye-hunter.v1', kind: 'director-combat-tick', shots: [], hits: [hit] };
}

function acceptPickup(before: ArenaSimulationState): Accepted {
    const result = resolvePickupIntent(before, {
        pickupId: before.pickups[0]!.id,
        sessionId: GUEST,
        position: GUEST_POSITION,
        seq: 1,
        sentAtEpochMs: nowEpochMs
    }, nowEpochMs);
    if (!result.accepted) {
        throw new Error('The pickup was refused.');
    }
    return { message: { protocol: 'ar-eye-hunter.v1', kind: 'director-pickup-accepted', accepted: result.acceptedPickup }, state: result.state };
}

function acceptMatchStart(before: ArenaSimulationState): Accepted {
    const intent = { matchId: 'match', directorSessionId: DIRECTOR, durationMs: 60_000, sentAtEpochMs: nowEpochMs } as const;
    const result = startArenaMatch(before, intent, nowEpochMs);
    if (!result.accepted) {
        throw new Error(`The match start was refused: ${result.reason}`);
    }
    return { message: { protocol: 'ar-eye-hunter.v1', kind: 'director-match-started', accepted: result.acceptedMatch }, state: result.state };
}

function toSnapshot(state: ArenaSimulationState): ArenaSnapshot {
    return toArenaSnapshot(state, arenaRoomRef.groupId, nowEpochMs);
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

async function receiveEvent(page: DirectorPage, payload: GameRealtimeMessage): Promise<void> {
    await act(async () =>
        readMatchConfig().onEvent!(createRallarGameEnvelope({ protocol: 'ar-eye-hunter.v1', kind: 'event', roomRef: arenaRoomRef, seq: 1, ...page, payload }))
    );
}
