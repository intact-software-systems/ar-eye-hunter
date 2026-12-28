// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { arenaRoomRef, ArenaRuntimeTestHarness, mockMatch, mockRallar, session, waitForState } from './arena-runtime-test-harness.ts';

import type { ArenaPickupState, ArenaSnapshot, PickupAccepted, PlayerHitAccepted } from '@ar-eye-hunter/arena-contracts.ts';
import { createInitialArenaState, spawnWeaponPickup, toArenaSnapshot, upsertPlayerPose } from '@ar-eye-hunter/simulation.ts';
import { BrowserRealtimeSendRuntime } from '@shared-web/browser/realtime/browser-realtime-send-runtime.ts';
import { BrowserRealtimeWaitingSends } from '@shared-web/browser/realtime/browser-realtime-waiting-sends.ts';
import {
    createRallarGameEnvelope,
    createRallarGameSequenceTracker,
    type RallarGameEnvelope,
    type RallarGameSendResult
} from '@shared-web/game/mod.ts';
import type { GameRealtimeMessage } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { ARENA_RALLAR_DEFAULTS } from '../../../apps/ar-eye-hunter-v1/src/game/arena-rallar-defaults.ts';
import { ARENA_ROOM_SCOPE, arenaRoomEntry } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/arena-room-entry.ts';
import { ARENA_COMBAT_TICK_MS } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/arena-combat-tick.ts';
import {
    ARENA_RALLAR_GAME_DATA_CHANNEL_LANES,
    ARENA_RALLAR_GAME_LANE_IDS,
    createArenaRallarGameMatch
} from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { createDefaultApiMiddlewareTestDouble } from '../shared-web/api-middleware-test-double.ts';
import { createNativeRealtimeConnection } from '../shared-web/realtime/native-realtime-lane-fixture.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

type ArenaMatchConfig = Parameters<typeof createArenaRallarGameMatch>[0];

const ATTACKER = 'peer-1';
const TARGET = 'target';
const DIRECTOR = session.sessionId;
const HIT_INTERVAL_MS = 200;
const HIT_COUNT = 25;

/** Nothing here opens a lane by itself, so a send waits until the test opens the lane or its wait ends. */
class DirectorEgress {
    readonly events: GameRealtimeMessage['kind'][] = [];
    readonly hits: PlayerHitAccepted[] = [];
    readonly pickups: PickupAccepted[] = [];
    /** The arenas sent through the director relay, which owns its own order. */
    readonly relayed: ArenaSnapshot[] = [];
    readonly lane = createSnapshotLane();
    sendEvent: (event: GameRealtimeMessage) => Promise<void> = async () => {};

    install(): void {
        mockMatch.publishEvent.mockImplementation(async (event) => {
            this.events.push(event.kind);
            if (event.kind === 'director-combat-tick') {
                this.hits.push(...event.hits);
            }
            if (event.kind === 'director-pickup-accepted') {
                this.pickups.push(event.accepted);
            }
            await this.sendEvent(event);
            return { status: 'sent' };
        });
        mockMatch.publishSnapshot.mockImplementation(async (snapshot: ArenaSnapshot, options: Readonly<{ reliable: boolean; }>) => {
            if (options.reliable) {
                this.relayed.push(snapshot);
                return { status: 'sent' };
            }
            return await this.lane.send(snapshot);
        });
    }
}

describe('what a director judges and sends while a snapshot of its arena waits for a lane', () => {
    const arena = new ArenaRuntimeTestHarness();

    beforeEach(() => arena.reset());
    afterEach(async () => {
        await arena.dispose();
        mockMatch.publishEvent.mockReset().mockResolvedValue({ status: 'sent' });
        mockMatch.publishSnapshot.mockReset();
    });

    it('judges five hits a second in time, and the player whose lane opens at last gets the newest arena alone', async () => {
        const { config, egress } = await mountDirector(arena);
        const receive = createSocket(config);
        for (let seq = 1; seq <= HIT_COUNT; seq += 1) {
            receive(createHit(seq));
            await advance(HIT_INTERVAL_MS);
        }

        expect(arena.current?.playerHitRefusals).toEqual({});
        expect(egress.hits.map((hit) => hit.intent.shot.seq)).toEqual(Array.from({ length: HIT_COUNT }, (_, index) => index + 1));
        await egress.lane.open();
        expect(egress.lane.readArrivals()).toEqual([arena.current?.arenaSnapshot?.revision]);
    });

    it('sends the arena of each hit at once, and the hits of a tick as one message in the order judged', async () => {
        const { config, egress } = await mountDirector(arena);
        await egress.lane.open();
        const receive = createSocket(config);
        [2, 1, 3].forEach((seq) => receive(createHit(seq)));
        await advance(0);
        expect(egress.lane.readArrivals().at(-1)).toBe(arena.current?.arenaSnapshot?.revision);
        expect(egress.events).toEqual([]);

        await advance(ARENA_COMBAT_TICK_MS);
        expect(egress.events).toEqual(['director-combat-tick']);
        expect(egress.hits.map((hit) => hit.intent.shot.seq)).toEqual([2, 1, 3]);
    });

    it('sends a hit before the pickup judged after it', async () => {
        const { config, egress } = await mountDirector(arena);
        const pickup = arena.current!.arenaSnapshot!.pickups[0]!;
        const receive = createSocket(config);
        receive(createHit(1));
        receive(createPickupIntent(pickup));
        await advance(0);

        expect(egress.events).toEqual(['director-combat-tick', 'director-pickup-accepted']);
    });

    it.each(
        [
            { way: 'leaves the room', mock: mockRallar.rooms.leave, go: () => arena.current?.leaveRoom() },
            { way: 'creates another room', mock: mockRallar.rooms.createAndSwitch, go: () => arena.current?.createArenaRoom() },
            { way: 'joins another room', mock: mockRallar.rooms.enter, go: () => arena.current?.joinRoom('arena-2') },
            { way: 'joins any open room', mock: mockRallar.rooms.quickJoin, go: () => arena.current?.quickJoinArenaRoom() },
            { way: 'enters a room to watch', mock: mockRallar.rooms.join, go: () => arena.current?.watchRoom('arena-2') },
            { way: 'returns to a recent room', mock: mockRallar.rooms.join, go: returnToRecentRoom }
        ] as const
    )('sends the open tick before its page $way, and holds nothing back meanwhile', async ({ mock, go }) => {
        const { config, egress } = await mountDirector(arena);
        const gone = Promise.withResolvers<never>();
        const sentBefore: number[] = [];
        (mock as Mock).mockImplementationOnce(() => {
            sentBefore.push(egress.hits.length);
            return gone.promise;
        });
        await act(async () => config.onIntent?.(createHit(1)));
        expect(egress.hits).toEqual([]);
        await act(async () => void go()?.catch(() => {}));
        expect(sentBefore).toEqual([1]);

        await act(async () => config.onIntent?.(createHit(2)));
        expect(egress.hits.map((hit) => hit.intent.shot.seq)).toEqual([1, 2]);
        await act(async () => gone.reject(new Error('The page stayed in its room.')));
        await act(async () => config.onIntent?.(createHit(3)));
        expect(egress.hits).toHaveLength(2);
    });

    it.each(
        [
            { way: 'joins another room', mock: mockRallar.rooms.enter, go: () => arena.current?.joinRoom('arena-2') },
            { way: 'joins any open room', mock: mockRallar.rooms.quickJoin, go: () => arena.current?.quickJoinArenaRoom() }
        ] as const
    )('$way only once its leave has ended, and holds no hit back until it is there', async ({ mock, go }) => {
        const { config, egress } = await mountDirector(arena);
        const left = Promise.withResolvers<never>();
        const gone = Promise.withResolvers<never>();
        mockRallar.rooms.leave.mockReturnValueOnce(left.promise);
        (mock as Mock).mockClear().mockReturnValueOnce(gone.promise);
        await act(async () => void arena.current?.leaveRoom());
        await act(async () => void go()?.catch(() => {}));
        await act(async () => config.onIntent?.(createHit(1)));
        expect(egress.hits).toHaveLength(1);
        expect(mock).not.toHaveBeenCalled();

        await act(async () => left.reject(new Error('The server refused the leave.')));
        expect(mock).toHaveBeenCalled();
        await act(async () => config.onIntent?.(createHit(2)));
        expect(egress.hits).toHaveLength(2);

        await act(async () => gone.reject(new Error('The page stayed in its room.')));
        await act(async () => config.onIntent?.(createHit(3)));
        expect(egress.hits).toHaveLength(2);
    });

    it('sends the open tick before its page leaves while no server can be told', async () => {
        const { config, egress } = await mountDirector(arena);
        await act(async () => config.onIntent?.(createHit(1)));
        expect(egress.hits).toEqual([]);
        mockRallar.ws.status.mockReturnValue({ ...mockRallar.ws.status(), isOpen: false, reconnecting: true });
        await act(async () => arena.current?.leaveRoom());

        expect(egress.hits).toHaveLength(1);
    });

    it('sends the open tick before its page signs out, while its match still runs', async () => {
        const { config, egress } = await mountDirector(arena);
        const sentBeforeStop: number[] = [];
        mockMatch.stop.mockImplementation(() => {
            sentBeforeStop.push(egress.hits.length);
        });
        await act(async () => config.onIntent?.(createHit(1)));
        expect(egress.hits).toEqual([]);
        await act(async () => arena.current?.logout());

        expect(sentBeforeStop[0]).toBe(1);
        expect(egress.hits).toHaveLength(1);
    });

    it('judges a hit that arrives behind a pickup before the pickup\'s snapshot found a lane', async () => {
        const { config, egress } = await mountDirector(arena);
        const pickup = arena.current!.arenaSnapshot!.pickups[0]!;
        const receive = createSocket(config);
        receive(createPickupIntent(pickup));
        receive(createHit(1));
        await advance(ARENA_COMBAT_TICK_MS);

        expect(egress.pickups.map((accepted) => accepted.intent.pickupId)).toEqual([pickup.id]);
        expect(egress.hits).toHaveLength(1);
        await egress.lane.open();
        expect(egress.lane.readArrivals()).toEqual([arena.current?.arenaSnapshot?.revision]);
    });

    it('sends the arena held once a pickup is announced, not the one from before a hit', async () => {
        const { config, egress } = await mountDirector(arena);
        const pickup = arena.current!.arenaSnapshot!.pickups[0]!;
        const announced = Promise.withResolvers<void>();
        egress.sendEvent = async (event) => event.kind === 'director-pickup-accepted' ? await announced.promise : undefined;
        await egress.lane.open();
        void config.onIntent?.(createPickupIntent(pickup));
        await advance(10);
        void config.onIntent?.(createHit(1));
        await advance(10);
        announced.resolve();
        await advance(10);

        const newest = arena.current?.arenaSnapshot?.revision;
        expect(egress.lane.readArrivals()).toEqual([newest, newest]);
    });

    it('sends no player its arena once it asks the players for theirs', async () => {
        const { config, egress } = await mountDirector(arena);
        const announced = Promise.withResolvers<void>();
        egress.sendEvent = async (event) => event.kind === 'director-pickup-accepted' ? await announced.promise : undefined;
        await act(async () => void config.onIntent?.(createPickupIntent(arena.current!.arenaSnapshot!.pickups[0]!)));
        await act(async () => egress.lane.open());
        directRoom();
        await act(async () => announced.resolve());
        await advance(10);

        expect(config.readSnapshot()).toBeUndefined();
        expect(egress.pickups).toHaveLength(1);
        expect(egress.lane.readArrivals()).toEqual([]);
    });

    it('shows a send that failed, and sends the arena of the hit after it', async () => {
        const { config, egress } = await mountDirector(arena);
        await egress.lane.open();
        mockMatch.publishSnapshot.mockRejectedValueOnce(new Error('The room has no admitted presence.'));
        await act(async () => config.onIntent?.(createHit(1)));
        expect(arena.current?.transportDiagnostics.error).toBe('The room has no admitted presence.');

        await act(async () => config.onIntent?.(createHit(2)));
        await advance(10);
        expect(egress.lane.readArrivals()).toEqual([arena.current?.arenaSnapshot?.revision]);
    });
});

interface SnapshotLane {
    readonly send: (snapshot: ArenaSnapshot) => Promise<RallarGameSendResult>;
    readonly open: () => Promise<void>;
    /** The revisions the player takes, by the match's own sequence check. */
    readonly readArrivals: () => readonly number[];
}

/** The game's snapshot lane to one player, over the shared realtime send; it stays shut until `open`. */
function createSnapshotLane(): SnapshotLane {
    const config = ARENA_RALLAR_GAME_DATA_CHANNEL_LANES.find((lane) => lane.id === ARENA_RALLAR_GAME_LANE_IDS.snapshot);
    if (!config) {
        throw new Error('The game has no snapshot lane.');
    }
    const connection = createNativeRealtimeConnection(config.id, config.flowControl);
    const connected = createDefaultApiMiddlewareTestDouble();
    const context = { ...connected, middleware: { ...connected.middleware, webRtcConnectionService: connection.service } };
    const runtime = new BrowserRealtimeSendRuntime({
        connect: async () => context,
        readSession: () => context.session,
        readDefaultRoom: () => undefined,
        readCurrentRoomRef: () => undefined,
        resolveRoomTransportTarget: () => {
            throw new Error('These sends name their player, not a room.');
        },
        resolveRoomRef: () => undefined,
        resolveLaneId: () => config.id,
        resolveOpenTimeoutMs: () => ARENA_RALLAR_DEFAULTS.realtime!.openTimeoutMs!,
        waitingSends: new BrowserRealtimeWaitingSends(),
        onJson: () => () => {}
    });
    connection.service.ensurePeerConnectionStarted(TARGET, true);
    const readNative = () => connection.nativePeer(TARGET).channels.find((channel) => channel.label === config.id)!;
    let seq = 0;
    return {
        // Key and age as `RallarGameMatchEgressRuntime.publishSnapshot` gives them.
        send: async (snapshot) => {
            const data = { ...toEnvelope('snapshot', DIRECTOR, snapshot), seq: seq += 1 };
            const [sent] = await runtime.sendJson({ peerIds: [TARGET], data, key: `snapshot:${DIRECTOR}`, maxAgeMs: 500 });
            return { status: sent?.result.status === 'sent' ? 'sent' : 'not-ready', transport: 'realtime' };
        },
        open: async () => {
            await act(async () => {
                await readNative().open();
                await vi.advanceTimersByTimeAsync(0);
            });
        },
        readArrivals: () => {
            const received = createRallarGameSequenceTracker();
            return readNative().sent
                .map((frame) => JSON.parse(String(frame)) as RallarGameEnvelope<ArenaSnapshot>)
                .filter((envelope) => received.accept(envelope).accepted)
                .map((envelope) => envelope.payload.revision);
        }
    };
}

/** The page's socket: it hands over one message after the other. */
function createSocket(config: ArenaMatchConfig): (envelope: ReturnType<typeof createHit>) => void {
    let delivery = Promise.resolve();
    return (envelope) => {
        delivery = delivery.then(async () => await config.onIntent?.(envelope));
    };
}

/** From here the match reads the page as its fresh director, which first asks the players for the room's arena. */
function directRoom(): void {
    mockMatch.status.mockReturnValue({ ...mockMatch.status(), localPeerId: session.sessionId, directorPeerId: session.sessionId, directorIsFresh: true });
}

/** A page that directs its room, with more targets in one place than the shots of the test bring down. */
async function mountDirector(
    arena: ArenaRuntimeTestHarness
): Promise<{ readonly config: ArenaMatchConfig; readonly egress: DirectorEgress; }> {
    await arena.render();
    await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
    vi.useFakeTimers({ now: Date.now() });
    const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
    if (!config) {
        throw new Error('The connected arena has no match.');
    }
    await act(async () => config.onSnapshot?.(toEnvelope('snapshot', 'director-session', createDuelArena())));
    const egress = new DirectorEgress();
    egress.install();
    return { config, egress };
}

function createDuelArena(): ArenaSnapshot {
    const now = Date.now();
    const attacker = { ...createPlayerPoseFixture(ATTACKER, 1, now), position: [0, 1.72, 0] as const };
    const target = createPlayerPoseFixture(TARGET, 1, now);
    const state = [attacker, { ...target, position: [0, 1.72, 9] as const, vitals: { ...target.vitals!, health: 10_000 } }]
        .reduce((arena, pose) => upsertPlayerPose(arena, pose, now), createInitialArenaState(44, now));
    const armed = spawnWeaponPickup(state, now);
    const pickups = armed.pickups.map((pickup) => ({ ...pickup, position: attacker.position }));
    return toArenaSnapshot({ ...armed, pickups }, arenaRoomRef.groupId, now);
}

function createPickupIntent({ id, position }: ArenaPickupState) {
    return toEnvelope<GameRealtimeMessage>('intent', ATTACKER, {
        protocol: 'ar-eye-hunter.v1',
        kind: 'pickup-intent',
        intent: { pickupId: id, sessionId: ATTACKER, position, seq: 1, sentAtEpochMs: Date.now() }
    });
}

function createHit(seq: number) {
    const sentAtEpochMs = Date.now();
    return toEnvelope<GameRealtimeMessage>('intent', ATTACKER, {
        protocol: 'ar-eye-hunter.v1',
        kind: 'player-hit-intent',
        intent: {
            shot: {
                sessionId: ATTACKER,
                username: ATTACKER,
                color: '#00ffaa',
                origin: [0, 1.72, 0],
                direction: [0, 0, 1],
                seq,
                sentAtEpochMs,
                weaponKind: 'pulse-rifle'
            },
            targetSessionId: TARGET,
            predictedImpact: [0, 1.72, 9],
            sentAtEpochMs
        }
    });
}

function toEnvelope<T>(kind: 'intent' | 'snapshot', senderId: string, payload: T) {
    return createRallarGameEnvelope({
        protocol: 'ar-eye-hunter.v1',
        kind,
        roomRef: arenaRoomRef,
        senderId,
        senderGenerationId: `generation-${senderId}`,
        seq: 1,
        directorEpoch: 1,
        sentAtEpochMs: Date.now(),
        payload
    });
}

async function returnToRecentRoom(): Promise<void> {
    arenaRoomEntry.returnTo({ ...ARENA_ROOM_SCOPE, groupId: 'arena-2' }, session.clientId);
    await arenaRoomEntry.resume();
}

async function advance(elapsedMs: number): Promise<void> {
    await act(async () => void await vi.advanceTimersByTimeAsync(elapsedMs));
}
