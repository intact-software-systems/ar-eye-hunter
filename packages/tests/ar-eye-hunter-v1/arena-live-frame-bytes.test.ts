import {
    computeRoomEnvelopeSize,
    RoomEnvelopeCapture,
    toRtcDirectCopy
} from '../shared-web/messages/room-envelope-capture.ts';
// After the envelope capture: its facade mocks must be registered before the modules they replace load.
import { PUBLICATION_WORKLOAD_GAME_FRAME_BYTES } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/game-frames/publication-workload-game-frame-bytes.ts';
import { BrowserDirectorOutputChannels } from '@shared-web/browser/director/browser-director-output-channels.ts';
import { BrowserDirectorRelayTransport } from '@shared-web/browser/director/browser-director-relay-transport.ts';
import type {
    RallarDirectorIntentLifetime,
    RallarDirectorRelayClaim,
    RallarDirectorRelayEnvelope,
    RallarDirectorStatus
} from '@shared-web/browser/director/rallar-director-facade.ts';
import type { RallarTypedMessageChannel } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import {
    createRallarGameEnvelope,
    type RallarGameEnvelope,
    type RallarGameEnvelopeKind
} from '@shared-web/game/envelopes.ts';
import { resolveRallarGameTypeIds } from '@shared-web/game/match.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES } from '@shared/api/rallar-validation.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { estimateRallarMotionVelocity } from '@shared/rallar-motion/kinematics.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { describe, expect, it, vi } from 'vitest';

import {
    GAME_PROTOCOL,
    type ArenaSimulationState,
    type ArenaSnapshot,
    type PickupIntent,
    type PlayerHitIntent,
    type ShotIntent,
    type Vec3Tuple
} from '@ar-eye-hunter/arena-contracts.ts';
import { createSystemEvent } from '@ar-eye-hunter/arena-events.ts';
import { startArenaMatch } from '@ar-eye-hunter/arena-match.ts';
import { forwardFromAngles } from '@ar-eye-hunter/arena-math.ts';
import { createInitialCombatState, createInitialVitalsState } from '@ar-eye-hunter/arena-player-state.ts';
import { resolveShot, stepArenaTargets } from '@ar-eye-hunter/arena-targets.ts';
import { createInitialLoadoutState } from '@ar-eye-hunter/arena-weapons.ts';
import {
    applyArenaEvent,
    createInitialArenaState,
    HIT_MAX_AGE_MS,
    resolvePickupIntent,
    resolvePlayerHitIntent,
    spawnWeaponPickup,
    stepArenaDirectorState,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
import {
    GAME_DIRECTOR_TOPIC_ID,
    type ArenaCombatTickMessage,
    type ArenaDirectorPoseFrame,
    type GameRealtimeMessage,
    type PlayerPose
} from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { ArenaCombatTick } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/arena-combat-tick.ts';
import {
    toArenaDirectorPoseFrame,
    type ArenaAcceptedPose
} from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/to-arena-director-pose-frame.ts';
import type { ArenaPeerShotMessage } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/messages/use-arena-peer-message-acceptance.ts';
import { createDeterministicAvatarProfile } from '../../../apps/ar-eye-hunter-v1/src/game/avatarProfile.ts';
import { colorForId } from '../../../apps/ar-eye-hunter-v1/src/game/color.ts';
import { ARENA_POSE_FRAME_PUBLICATION } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';

type LocalPose = Omit<PlayerPose, 'sessionId' | 'username' | 'color'>;

const NOW = 1_764_000_000_000;
const SESSION_IDS = Array.from(
    { length: 16 },
    (_, index) => `6f1d2c3b-4a5e-4f60-8172-93a4b5c6d7${(index + 16).toString(16)}`
);
const USERNAMES = [
    'nightshade_77',
    'ana',
    'pixel_reaper',
    'kestrel',
    'glitchwitch',
    'm0rtimer',
    'saltyspoon',
    'quietstorm',
    'vex',
    'bluebottle99',
    'orbweaver',
    'hollowpoint',
    'tinfoil_tom',
    'marigold',
    'sir_blinks',
    'zed'
];
const PLAYER = SESSION_IDS[0]!;
const DIRECTOR = SESSION_IDS[1]!;
const ROOM_REF = { applicationId: 'ar-eye-hunter', workspaceId: 'default', groupId: '0b7e5a52-8d1c-4c3f-a6e2-5f9d2b1c7e40' };
const GENERATION_ID = 'c4a8e2f1-7b3d-4e9a-8c5f-1d2e3f4a5b6c';
const SERVER_PEER_ID = 'a2c4e6f8-1b3d-4f5a-9c7e-0d2f4b6a8c1e';
const TYPE_IDS = resolveRallarGameTypeIds(GAME_DIRECTOR_TOPIC_ID);
const APPOINTMENT = {
    version: 1,
    mode: 'appointed-spa',
    sessionId: DIRECTOR,
    principalId: DIRECTOR,
    epoch: 3,
    appointedAtEpochMs: NOW - 60_000,
    heartbeatTtlMs: 10_000
} as const;
const DIRECTOR_STATUS: RallarDirectorStatus = {
    roomRef: ROOM_REF,
    roomId: ROOM_REF.groupId,
    role: 'director',
    state: 'fresh',
    isDirector: true,
    isFresh: true,
    active: true,
    freshness: 'fresh',
    nowEpochMs: NOW,
    appointment: APPOINTMENT
};
const CLIENT_STATUS: RallarDirectorStatus = { ...DIRECTOR_STATUS, role: 'client', isDirector: false };
const FIGURES = PUBLICATION_WORKLOAD_GAME_FRAME_BYTES.arEyeHunter;

/** As `RallarGameMatchRoutingRuntime.createEnvelope` stamps every match send; AR Eye states no match id. */
function toGameEnvelope<T>(kind: RallarGameEnvelopeKind, payload: T, senderId = PLAYER): RallarGameEnvelope<T> {
    return createRallarGameEnvelope({
        protocol: GAME_PROTOCOL,
        kind,
        roomRef: ROOM_REF,
        senderId,
        senderGenerationId: GENERATION_ID,
        seq: 18_234,
        directorEpoch: APPOINTMENT.epoch,
        sentAtEpochMs: NOW,
        payload
    });
}

/** A data-channel lane frame: `QRtcDataChannel.sendJson` writes `JSON.stringify(data)` and nothing around it. */
function toLaneFrameBytes<T>(frame: T): number {
    return computeUtf8ByteLength(JSON.stringify(frame));
}

/** As `sendArenaPose` completes a local pose (use-arena-presence-actions.ts), with the deterministic avatar. */
function toPlayerPose(index: number, local: LocalPose): PlayerPose {
    const sessionId = SESSION_IDS[index]!;
    const username = USERNAMES[index]!;
    return {
        ...local,
        sessionId,
        username,
        color: colorForId(sessionId),
        avatarProfile: createDeterministicAvatarProfile(sessionId, username)
    };
}

/** A player that has just spawned: the initial vitals, loadout and zero velocity of its first pose. */
const SPAWNED_POSE: LocalPose = {
    position: [0, 1.05, 0],
    rotation: [0, 0, 0],
    velocity: [0, 0, 0],
    score: 0,
    combo: 0,
    overdrive: 0,
    vitals: createInitialVitalsState(),
    loadout: createInitialLoadoutState(),
    seq: 1,
    sentAtEpochMs: NOW
};

/**
 * As `publishLocalPose` (arena-scene-step.ts) builds it mid-match: a position the movement step rounds to three
 * decimals, `round3` angles, and the velocities `estimateRallarMotionVelocity` divides out at full precision.
 */
function toMovingPose(offset: number): LocalPose {
    const position: Vec3Tuple = [12.437 - offset, 1.05, -8.912 + offset];
    const rotation: Vec3Tuple = [-0.183, 2.716, 0];
    return {
        position,
        rotation,
        velocity: estimateRallarMotionVelocity(
            { observedAtEpochMs: NOW - 17, position: [12.31 - offset, 1.05, -8.794 + offset] },
            { observedAtEpochMs: NOW, position }
        ),
        angularVelocity: estimateRallarMotionVelocity(
            { observedAtEpochMs: NOW - 17, position: [-0.171, 2.694, 0] },
            { observedAtEpochMs: NOW, position: rotation }
        ),
        score: 1_284,
        combo: 3,
        overdrive: 47,
        vitals: {
            health: 64.5,
            maxHealth: 100,
            deaths: 2,
            kills: 5,
            respawnedAtEpochMs: NOW - 41_250,
            lastDamagedAtEpochMs: NOW - 3_120
        },
        loadout: { weaponKind: 'rail-lance', tier: 3, pickedAtEpochMs: NOW - 22_400 },
        seq: 3_481,
        sentAtEpochMs: NOW
    };
}

const SPAWNED = toPlayerPose(1, SPAWNED_POSE);
const MOVING = toPlayerPose(0, toMovingPose(0));

/** The director relay's sends over a real messages facade, each recorded at its carrier. */
class DirectorRelayFixture {
    public readonly capture: RoomEnvelopeCapture;
    private readonly transport: BrowserDirectorRelayTransport;
    private readonly outputs: RallarTypedMessageChannel<RallarDirectorRelayEnvelope<RallarGameEnvelope<GameRealtimeMessage>>>;
    private readonly snapshots: RallarTypedMessageChannel<RallarDirectorRelayEnvelope<RallarGameEnvelope<ArenaSnapshot>>>;

    public constructor(sessionId: string, memberCount: number) {
        this.capture = new RoomEnvelopeCapture({
            sessionId,
            serverPeerId: SERVER_PEER_ID,
            roomRef: ROOM_REF,
            memberSessionIds: SESSION_IDS.slice(0, memberCount),
            queueEngine: new InboxOutboxEngine({ nowEpochMs: () => Date.now(), random: () => 0.5, reportTaskFailure: () => undefined })
        });
        this.transport = new BrowserDirectorRelayTransport({
            messages: this.capture.facade.messages,
            readSession: () => this.capture.readSession(),
            isWebSocketDown: () => false
        });
        this.outputs = new BrowserDirectorOutputChannels({ messages: this.capture.facade.messages })
            .open({ topicId: GAME_DIRECTOR_TOPIC_ID, typeId: TYPE_IDS.event });
        this.snapshots = this.capture.facade.messages.room({
            topicId: GAME_DIRECTOR_TOPIC_ID,
            typeId: TYPE_IDS.snapshot,
            purpose: 'notification',
            access: 'members'
        });
    }

    /** `publishEvent` without an ack: best effort on the relay's edge-ordered output, RTC first. */
    public async sendEvent(message: GameRealtimeMessage): Promise<ALMessage> {
        await this.transport.sendRoomEnvelope({
            current: DIRECTOR_STATUS,
            topicId: GAME_DIRECTOR_TOPIC_ID,
            typeId: TYPE_IDS.event,
            channel: this.outputs,
            ack: undefined,
            payload: toGameEnvelope('event', message, DIRECTOR)
        });
        return this.capture.rtc.at(-1)!;
    }

    /**
     * A copy of `RallarGameLiveChannelRuntime`'s send, not the runtime itself: its channel declaration and send options
     * restated over the real publication stage, where a value that finds its lane idle is admitted at once. The
     * fixture's capture is given a real queue engine for the stage to run on.
     */
    public async sendLive(frame: ArenaDirectorPoseFrame): Promise<ALMessage> {
        const sent = this.capture.rtc.length;
        const channel = this.capture.facade.messages.room<RallarGameEnvelope<ArenaDirectorPoseFrame>>({
            topicId: GAME_DIRECTOR_TOPIC_ID,
            typeId: TYPE_IDS.live,
            purpose: 'live',
            access: 'members',
            publication: ARENA_POSE_FRAME_PUBLICATION
        });
        await channel.send(toGameEnvelope('live', frame, DIRECTOR), {
            roomRef: ROOM_REF,
            resourceId: 'rallar-game-live',
            strategy: 'rtc-with-ws-fallback'
        });
        await vi.waitFor(() => expect(this.capture.rtc.length).toBe(sent + 1));
        return this.capture.rtc.at(-1)!;
    }

    /** A client's `sendIntent` to the room's leader; nothing confirms it here, so only its envelope is read. */
    public async sendIntent(
        message: GameRealtimeMessage,
        lifetime: RallarDirectorIntentLifetime | RallarDirectorRelayClaim
    ): Promise<ALMessage> {
        const sent = { rtc: this.capture.rtc.length, ws: this.capture.ws.length };
        void this.transport.sendCommand({
            current: CLIENT_STATUS,
            topicId: GAME_DIRECTOR_TOPIC_ID,
            typeId: TYPE_IDS.intent,
            payload: toGameEnvelope('intent', message),
            lifetime
        });
        await vi.waitFor(() => expect(this.capture.rtc.length + this.capture.ws.length).toBe(sent.rtc + sent.ws + 1));
        return this.capture.rtc.length > sent.rtc ? this.capture.rtc.at(-1)! : this.capture.ws.at(-1)!;
    }

    /** The relay session's heartbeat payload (browser-director-relay-session.ts), WS first, best effort. */
    public async sendHeartbeat(): Promise<ALMessage> {
        await this.transport.sendHeartbeat({
            current: DIRECTOR_STATUS,
            topicId: GAME_DIRECTOR_TOPIC_ID,
            typeId: TYPE_IDS.heartbeat,
            payload: { sessionId: APPOINTMENT.sessionId, epoch: APPOINTMENT.epoch }
        });
        return this.capture.ws.at(-1)!;
    }

    /** A reliable match snapshot, which `publishSnapshot` hands to the relay: best effort, RTC first. */
    public async sendSnapshot(snapshot: ArenaSnapshot): Promise<ALMessage> {
        await this.transport.sendRoomEnvelope({
            current: DIRECTOR_STATUS,
            topicId: GAME_DIRECTOR_TOPIC_ID,
            typeId: TYPE_IDS.snapshot,
            channel: this.snapshots,
            ack: undefined,
            payload: toGameEnvelope('snapshot', snapshot, DIRECTOR)
        });
        return this.capture.rtc.at(-1)!;
    }
}

/** Six players' latest accepted poses, each accepted just now, as the director holds them. */
function toAcceptedPoses(playerCount: number): ReadonlyMap<string, ArenaAcceptedPose> {
    return new Map(
        Array.from({ length: playerCount }, (_, index) => {
            const pose = toPlayerPose(index, toMovingPose(index * 0.731));
            return [pose.sessionId, { pose, acceptedAtMonotonicMs: NOW }] as const;
        })
    );
}

/** As `createLocalShot` (arena-scene-step.ts) aims it, completed with the session as `sendArenaShot` does. */
function toShot(origin: Vec3Tuple, direction: Vec3Tuple): ShotIntent {
    return {
        sessionId: PLAYER,
        username: USERNAMES[0]!,
        color: colorForId(PLAYER),
        origin,
        direction,
        weaponKind: 'pulse-rifle',
        charged: false,
        overdrive: false,
        seq: 212,
        sentAtEpochMs: NOW
    };
}

/** Two players four metres apart on one axis, the attacker aiming straight at the target. */
function toDuelState(): ArenaSimulationState {
    const attacker = toPlayerPose(0, { ...toMovingPose(0), position: [0, 1.05, -6], loadout: createInitialLoadoutState() });
    const target = toPlayerPose(1, { ...toMovingPose(0), position: [0, 1.05, -2] });
    const arena = createInitialArenaState(undefined, NOW - 90_000);
    return upsertPlayerPose(upsertPlayerPose(arena, attacker, NOW), target, NOW);
}

/** As `sendArenaPlayerHit` completes it (use-arena-combat-actions.ts). */
const HIT_INTENT: PlayerHitIntent = {
    shot: toShot([0, 1.05, -6], [0, 0, 1]),
    targetSessionId: DIRECTOR,
    targetSeq: 3_481,
    predictedImpact: [0, 1.05, -2.35],
    sentAtEpochMs: NOW
};

/** The local player standing on a weapon that dropped two seconds ago, and the intent `sendArenaPickupIntent` sends. */
function toPickupScene(): Readonly<{ state: ArenaSimulationState; intent: PickupIntent; }> {
    const arena = upsertPlayerPose(createInitialArenaState(undefined, NOW - 90_000), MOVING, NOW);
    const dropped = spawnWeaponPickup(arena, NOW - 2_000);
    const pickup = dropped.pickups[0]!;
    const intent: PickupIntent = { pickupId: pickup.id, sessionId: PLAYER, position: pickup.position, seq: 3_482, sentAtEpochMs: NOW };
    return { state: upsertPlayerPose(dropped, { ...MOVING, position: pickup.position, seq: 3_482 }, NOW), intent };
}

/** The shot the client resolves locally and sends as its intent: `resolveShot` along the moving pose's view. */
function toAcceptedShot(): Extract<GameRealtimeMessage, { kind: 'director-shot-accepted'; }> {
    const shot = toShot(MOVING.position, forwardFromAngles(MOVING.rotation[1], MOVING.rotation[0]));
    const { accepted } = resolveShot({ state: toDuelState(), combat: createInitialCombatState(), shot, nowEpochMs: NOW });
    return { protocol: GAME_PROTOCOL, kind: 'director-shot-accepted', accepted };
}

function toAcceptedHit(): Extract<ReturnType<typeof resolvePlayerHitIntent>, { accepted: true; }> {
    const resolution = resolvePlayerHitIntent({ state: toDuelState(), nowEpochMs: NOW, intent: HIT_INTENT });
    if (!resolution.accepted) {
        throw new Error(`The duel's hit was refused: ${resolution.reason}`);
    }
    return resolution;
}

function toCombatTick(shotCount: number, hitCount: number): ArenaCombatTickMessage {
    return {
        protocol: GAME_PROTOCOL,
        kind: 'director-combat-tick',
        shots: Array.from({ length: shotCount }, () => toAcceptedShot().accepted),
        hits: Array.from({ length: hitCount }, () => toAcceptedHit().acceptedHit)
    };
}

function toAcceptedPickup(): GameRealtimeMessage {
    const scene = toPickupScene();
    const resolution = resolvePickupIntent(scene.state, scene.intent, NOW);
    if (!resolution.accepted) {
        throw new Error(`The pickup was refused: ${resolution.reason}`);
    }
    return { protocol: GAME_PROTOCOL, kind: 'director-pickup-accepted', accepted: resolution.acceptedPickup };
}

/**
 * The director's arena with `playerCount` moving players. A full arena has played three minutes of a five-minute
 * match (waves, eye attacks, a grown target budget) and holds the most pickups (8) and events (24) the simulation keeps.
 */
function toArenaState(playerCount: number, full: boolean): ArenaSimulationState {
    let state = createInitialArenaState(undefined, NOW - 180_000);
    for (let index = 0; index < playerCount; index += 1) {
        state = upsertPlayerPose(state, toPlayerPose(index, toMovingPose(index * 0.731)), NOW - 180_000);
    }
    return full ? toFullArenaState(state) : state;
}

function toFullArenaState(joined: ArenaSimulationState): ArenaSimulationState {
    const intent = { matchId: 'b1e7c3a9-5d2f-4e8b-9a6c-3f1d7e5b2a90', directorSessionId: DIRECTOR, durationMs: 300_000 } as const;
    let state = startArenaMatch(joined, { ...intent, sentAtEpochMs: NOW - 180_000 }, NOW - 180_000).state;
    for (let at = NOW - 180_000; at <= NOW; at += 100) {
        state = stepArenaTargets(stepArenaDirectorState(state, at), 100, at);
    }
    for (let pickup = 0; pickup < 8; pickup += 1) {
        state = spawnWeaponPickup(state, NOW - 8_000 + pickup * 900);
    }
    while (state.events.length < 24) {
        state = applyArenaEvent(
            state,
            createSystemEvent({
                kind: 'player-hit',
                revision: state.revision + 1,
                nowEpochMs: NOW,
                position: [3.217, 1.05, -11.408],
                headline: `${USERNAMES[state.events.length % USERNAMES.length]} audited`
            })
        );
    }
    return state;
}

function toSnapshot(playerCount: number, full: boolean): ArenaSnapshot {
    return toArenaSnapshot(toArenaState(playerCount, full), ROOM_REF.groupId, NOW);
}

describe('AR Eye Hunter live frame bytes', () => {
    it('sends each pose to every peer on the motion lane, about 1.5 KB with its avatar profile', () => {
        const toPresence = (pose: PlayerPose) => toGameEnvelope('presence', { protocol: GAME_PROTOCOL, kind: 'player-pose', pose });

        expect(toLaneFrameBytes(toPresence(SPAWNED))).toBe(1_274);
        expect(toLaneFrameBytes(toPresence(MOVING))).toBe(FIGURES.playerPose.payloadBytes);
    });

    it('sends the same pose to the director as its input on the motion lane', () => {
        const toInput = (pose: PlayerPose) => toGameEnvelope('input', { protocol: GAME_PROTOCOL, kind: 'player-pose-intent', pose });

        expect(toLaneFrameBytes(toInput(SPAWNED))).toBe(1_278);
        expect(toLaneFrameBytes(toInput(MOVING))).toBe(FIGURES.playerPoseIntent.payloadBytes);
    });

    it('sends shot and hit intents to the director over RTC and a claiming pickup intent over WS', async () => {
        const client = new DirectorRelayFixture(PLAYER, 8);
        const pickup = toPickupScene().intent;

        const shot = await client.sendIntent(toAcceptedShot(), { ttlMs: HIT_MAX_AGE_MS });
        const hit = await client.sendIntent(
            { protocol: GAME_PROTOCOL, kind: 'player-hit-intent', intent: HIT_INTENT },
            { ttlMs: HIT_MAX_AGE_MS }
        );
        const claim = { resourceId: pickup.pickupId, ttlMs: 4_000 };
        const claimed = await client.sendIntent({ protocol: GAME_PROTOCOL, kind: 'pickup-intent', intent: pickup }, claim);

        expect(client.capture.rtc).toEqual([shot, hit]);
        expect(client.capture.ws).toEqual([claimed]);
        expect(computeRoomEnvelopeSize(shot)).toEqual(FIGURES.shotIntent);
        expect(computeRoomEnvelopeSize(hit)).toEqual(FIGURES.hitIntent);
        expect(computeRoomEnvelopeSize(claimed)).toEqual(FIGURES.pickupIntent);
    });

    it('publishes accepted shots and hits in a combat tick, and an accepted pickup alone', async () => {
        const director = new DirectorRelayFixture(DIRECTOR, 8);
        const shot = await director.sendEvent(toCombatTick(1, 0));
        const hitEvent = await director.sendEvent(toCombatTick(0, 1));
        const pickup = await director.sendEvent(toAcceptedPickup());

        expect(computeRoomEnvelopeSize(shot)).toEqual(FIGURES.combatTickOfOneShot);
        expect(computeRoomEnvelopeSize(hitEvent)).toEqual(FIGURES.combatTickOfOneHit);
        expect(computeRoomEnvelopeSize(pickup)).toEqual(FIGURES.pickupEvent);
    });

    it('divides the largest tick of sixteen players, two hitting shots each, into messages a room may carry', async () => {
        const director = new DirectorRelayFixture(DIRECTOR, 8);
        const { shots, hits } = toCombatTick(32, 32);
        const ticks: ArenaCombatTickMessage[] = [];
        const tick = new ArenaCombatTick({ timers: { nowMs: () => 0, schedule: () => () => {} }, publish: (message) => ticks.push(message) });
        shots.forEach((shot, index) => {
            tick.addShot(shot);
            tick.addHit(hits[index]!);
        });
        tick.publishOpen();

        const sizes: number[] = [];
        for (const message of ticks) {
            sizes.push(computeRoomEnvelopeSize(await director.sendEvent(message)).payloadBytes);
        }
        expect(ticks.flatMap((message) => message.hits)).toEqual(hits);
        expect(sizes).toEqual([49_603, 9_805]);
        expect(Math.max(...sizes)).toBeLessThan(RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES);
    });

    it('publishes six players\' poses as one director pose frame a tick on the live channel, larger on each RTC copy', async () => {
        const director = new DirectorRelayFixture(DIRECTOR, 8);
        const frame = toArenaDirectorPoseFrame(toAcceptedPoses(6), NOW);

        const sent = await director.sendLive(frame);

        expect(frame.poses).toHaveLength(6);
        expect(computeRoomEnvelopeSize(sent)).toEqual(FIGURES.directorPoseFrame);
        expect(computeRoomEnvelopeSize(toRtcDirectCopy(sent, DIRECTOR, SESSION_IDS.slice(0, 8))).envelopeBytes).toBe(9_763);
        expect(computeRoomEnvelopeSize(toRtcDirectCopy(sent, DIRECTOR, SESSION_IDS)).envelopeBytes).toBe(10_387);
    });

    it('sends a shot with no fresh director to every peer on the combat lane', () => {
        const peerShot: ArenaPeerShotMessage = { ...toAcceptedShot(), roomRef: ROOM_REF };

        expect(toLaneFrameBytes(peerShot)).toBe(FIGURES.peerShot.payloadBytes);
    });

    it('beats the director heartbeat at about 1.2 KB, most of it envelope', async () => {
        const director = new DirectorRelayFixture(DIRECTOR, 8);

        expect(computeRoomEnvelopeSize(await director.sendHeartbeat())).toEqual(FIGURES.heartbeat);
    });

    it('grows the arena snapshot with players and with a long match, on its lane and as a relay snapshot', async () => {
        const director = new DirectorRelayFixture(DIRECTOR, 16);
        const sizes: Record<string, readonly [number, number, number]> = {};
        for (const players of [2, 4, 8, 16]) {
            for (const full of [false, true]) {
                const snapshot = toSnapshot(players, full);
                const relayed = computeRoomEnvelopeSize(await director.sendSnapshot(snapshot));
                const lane = toLaneFrameBytes(toGameEnvelope('snapshot', snapshot, DIRECTOR));
                sizes[`${players} ${full ? 'full' : 'empty'}`] = [lane, relayed.payloadBytes, relayed.envelopeBytes];
            }
        }

        expect(sizes).toEqual({
            '2 empty': [6_710, 6_939, 8_830],
            '2 full': [17_347, 17_576, 20_613],
            '4 empty': [7_558, 7_787, 9_770],
            '4 full': [18_516, 18_745, 21_908],
            '8 empty': [9_252, 9_481, 11_648],
            '8 full': [
                FIGURES.laneSnapshot.payloadBytes,
                FIGURES.directorSnapshot.payloadBytes,
                FIGURES.directorSnapshot.envelopeBytes
            ],
            '16 empty': [12_627, 12_856, 15_391],
            '16 full': [25_579, 25_808, 29_739]
        });
    });

    it('sends the lane snapshot a hit leaves behind, with the two players of the duel', () => {
        const snapshot = toArenaSnapshot(toAcceptedHit().state, ROOM_REF.groupId, NOW);

        expect(toLaneFrameBytes(toGameEnvelope('snapshot', snapshot, DIRECTOR))).toBe(7_164);
    });
});
