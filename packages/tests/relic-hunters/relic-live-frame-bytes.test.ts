import { computeRoomEnvelopeSize, RoomEnvelopeCapture } from '../shared-web/messages/room-envelope-capture.ts';
// After the envelope capture: its facade mocks must be registered before the modules they replace load.
import { PUBLICATION_WORKLOAD_GAME_FRAME_BYTES } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/game-frames/publication-workload-game-frame-bytes.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { createRallarGameAuthorityEnvelope, resolveRallarGameAuthorityTypeIds } from '@shared/rallar-game/mod.ts';
import { RallarMotion } from '@shared/rallar-motion/mod.ts';
import { describe, expect, it, vi } from 'vitest';

import {
    applyRelicCommand,
    createProceduralRelicExpeditionBlueprint,
    createRelicGameFromBlueprint,
    legalMoveTargets,
    RELIC_CHARACTER_IDS,
    RELIC_PROTOCOL_VERSION,
    toPublicRelicSnapshot,
    toRelicPlannedRound,
    type RelicActionInput,
    type RelicCommand,
    type RelicGameState
} from '@relic-hunters/mod.ts';
import { toRelicActionRecordedEvent } from '@relic-hunters/server/relic-hunter-events.ts';
import { toRelicRoundTransitionEvent } from '@relic-hunters/server/to-relic-round-transition-event.ts';
import {
    RELIC_AUTHORITY_PROTOCOL,
    RELIC_AUTHORITY_REF,
    RELIC_AUTHORITY_TOPIC_ID
} from '../../../apps/relic-hunters-v1/src/game/rallar-game-authority-adapter.ts';
import type { RelicCommandDraft } from '../../../apps/relic-hunters-v1/src/game/runtime/relic-command-draft.ts';
import type { RelicMotionPayload } from '../../../apps/relic-hunters-v1/src/game/scene/networking.ts';
import { sendRelicWsCommand } from '../../../apps/relic-hunters-v1/src/game/send-relic-ws-command.ts';

const NOW = 1_764_000_000_000;
const SESSION_IDS = [
    '3e9b1c7a-52d4-4f8e-a1b6-7c2d9e0f4a10',
    '3e9b1c7a-52d4-4f8e-a1b6-7c2d9e0f4a11',
    '3e9b1c7a-52d4-4f8e-a1b6-7c2d9e0f4a12',
    '3e9b1c7a-52d4-4f8e-a1b6-7c2d9e0f4a13'
];
const USERNAMES = ['nightshade_77', 'kestrel', 'pixel_reaper', 'marigold'];
const GAME_ID = '7d4f2a91-0c3e-4b6a-8e5d-2f1a9c7b3e60';
const ROOM_REF = { applicationId: 'rallar-server', workspaceId: 'default', groupId: GAME_ID };
const SERVER_PEER_ID = 'a2c4e6f8-1b3d-4f5a-9c7e-0d2f4b6a8c1e';
const CREATED_AT = NOW - 600_000;
const FIGURES = PUBLICATION_WORKLOAD_GAME_FRAME_BYTES.relicHunters;

/** A data-channel lane frame: `QRtcDataChannel.sendJson` writes `JSON.stringify(data)` and nothing around it. */
function toLaneFrameBytes<T>(frame: T): number {
    return computeUtf8ByteLength(JSON.stringify(frame));
}

/** As `deliverRelicCommand` completes a draft (deliver-relic-command.ts). */
function toCommand(index: number, draft: RelicCommandDraft): RelicCommand {
    return { protocolVersion: RELIC_PROTOCOL_VERSION, gameId: GAME_ID, username: USERNAMES[index]!, ...draft } as RelicCommand;
}

function applyCommand(state: RelicGameState, index: number, draft: RelicCommandDraft, now: number): RelicGameState {
    const evaluation = { senderId: SESSION_IDS[index]!, now, presentPlayerIds: SESSION_IDS };
    return applyRelicCommand(state, toCommand(index, draft), evaluation).fold(
        (refusal) => {
            throw new Error(`Relic refused ${draft.kind}: ${refusal.message}`);
        },
        (applied) => applied.state
    );
}

/** The game the server creates when its expedition AI falls back to the procedural blueprint (relic-expedition-ai.ts). */
function createExpedition(): RelicGameState {
    const seed = `${GAME_ID}:create:${CREATED_AT}`;
    return createRelicGameFromBlueprint({
        gameId: GAME_ID,
        roomId: GAME_ID,
        blueprint: createProceduralRelicExpeditionBlueprint({ seed, source: 'procedural' }),
        now: CREATED_AT,
        setup: { source: 'procedural', seed, blueprintId: `procedural:${seed}` }
    }).fold(
        (refusal) => {
            throw new Error(refusal.message);
        },
        (created) => created
    );
}

/** Each hunter alternates searching its room and moving to a room it can reach; one with nowhere to go searches. */
function toAction(state: RelicGameState, index: number, round: number): RelicActionInput {
    const player = state.players.find((candidate) => candidate.playerId === SESSION_IDS[index])!;
    const targets = legalMoveTargets(state, player);
    return (round + index) % 2 === 0 || targets.length === 0
        ? { kind: 'search' }
        : { kind: 'move', targetRoomId: targets[(round + index) % targets.length] };
}

function isPlanning(state: RelicGameState, index: number): boolean {
    const player = state.players.find((candidate) => candidate.playerId === SESSION_IDS[index]);
    return state.phase === 'planning' && !!player && !player.escaped && !player.defeated;
}

/** `hunterCount` hunters joined and started, then `rounds` rounds played, each reviewed by the Keeper. */
function toExpedition(hunterCount: number, rounds: number): RelicGameState {
    let now = CREATED_AT + 10_000;
    let state = createExpedition();
    for (let index = 0; index < hunterCount; index += 1) {
        const join: RelicCommandDraft = { kind: 'join-expedition', characterId: RELIC_CHARACTER_IDS[index] };
        state = applyCommand(state, index, join, now += 1_000);
    }
    state = applyCommand(state, 0, { kind: 'start-expedition' }, now += 1_000);
    for (let round = 0; round < rounds && state.phase !== 'finished'; round += 1) {
        for (let index = 0; index < hunterCount; index += 1) {
            if (isPlanning(state, index)) {
                const action = toAction(state, index, round);
                state = applyCommand(state, index, { kind: 'submit-action', ...toRelicPlannedRound(state), action }, now += 7_000);
            }
        }
        if (state.phase === 'review') {
            state = applyCommand(state, 0, { kind: 'continue-review' }, now += 4_000);
        }
    }
    return state;
}

/** As `writeRelicLocalMotion` writes it (networking.ts), velocities from the scene's own kinematics estimator. */
function toWalkingMotion(): RelicMotionPayload {
    const estimator = RallarMotion.createKinematicsEstimator({ smoothingAlpha: 0.45, rotationWrap: { period: Math.PI * 2 } });
    const path: readonly (readonly [number, number, number])[] = [
        [-1.2734375000000002, 2.9406249999999997, 0.5287611093847261],
        [-1.3539062500000002, 2.8247187499999997, 0.5427611093847262],
        [-1.4410156250000004, 2.7055624999999987, 0.5567611093847263]
    ];
    const kinematics = path.map(([ox, oz, r], index) =>
        estimator.push({
            entityId: SESSION_IDS[0]!,
            observedAtEpochMs: NOW - 66 + index * 33,
            position: [ox, 0.65, oz],
            rotation: [0, r, 0]
        })
    ).at(-1)!;
    const [ox, oz, r] = path.at(-1)!;
    return {
        ...toIdleMotion(),
        roomId: 'treasure',
        seq: 1_202,
        ox,
        oz,
        r,
        phase: 'walk',
        vx: kinematics.velocity![0],
        vy: kinematics.velocity![1],
        vz: kinematics.velocity![2],
        vr: kinematics.angularVelocity![1]
    };
}

/** A hunter's first sample: standing at its room's centre, with no velocity estimated yet. */
function toIdleMotion(): RelicMotionPayload {
    return {
        protocol: 'relic.motion.v2',
        version: 2,
        roomRef: ROOM_REF,
        kind: 'relic-motion',
        pid: SESSION_IDS[0]!,
        roomId: 'entrance',
        seq: 1,
        y: 0.65,
        ox: 0,
        oz: 0,
        r: 0,
        phase: 'idle',
        sentAtEpochMs: NOW
    };
}

function startCapture(): RoomEnvelopeCapture {
    return new RoomEnvelopeCapture({
        sessionId: SESSION_IDS[0]!,
        serverPeerId: SERVER_PEER_ID,
        roomRef: ROOM_REF,
        memberSessionIds: SESSION_IDS
    });
}

/** `RallarGameAuthorityClient.publishSnapshotRepair`: the authority envelope over RTC, best effort for 5 s. */
async function sendSnapshotRepair(state: RelicGameState): Promise<ALMessage> {
    const capture = startCapture();
    const envelope = createRallarGameAuthorityEnvelope({
        protocol: RELIC_AUTHORITY_PROTOCOL,
        kind: 'snapshot',
        roomId: GAME_ID,
        senderId: SESSION_IDS[0]!,
        seq: 412,
        sentAtEpochMs: NOW,
        authority: RELIC_AUTHORITY_REF,
        payload: toPublicRelicSnapshot(state)
    });
    await capture.facade.messages.room({
        topicId: RELIC_AUTHORITY_TOPIC_ID,
        typeId: resolveRallarGameAuthorityTypeIds(RELIC_AUTHORITY_TOPIC_ID).snapshot,
        roomRef: ROOM_REF,
        purpose: 'notification',
        access: 'members'
    }).sendRtc(envelope, { reliability: 'best-effort', ack: 'none', ttlMs: 5_000 });
    await capture.stop();
    return capture.rtc[0]!;
}

/** The app's own `sendRelicWsCommand`; nothing acknowledges it here, so only its envelope is read. */
async function sendCommand(command: RelicCommand): Promise<ALMessage> {
    const capture = startCapture();
    await capture.facade.connect();
    void sendRelicWsCommand(capture.facade, GAME_ID, command);
    await vi.waitFor(() => expect(capture.ws).toHaveLength(1));
    await capture.stop();
    return capture.ws[0]!;
}

/** The server's snapshot publication payload (compute-relic-game-publications.ts). */
function toServerSnapshotBytes(state: RelicGameState): number {
    const snapshot = toPublicRelicSnapshot(state);
    return toLaneFrameBytes({ protocolVersion: state.protocolVersion, gameId: state.gameId, snapshot });
}

describe('Relic Hunters live frame bytes', () => {
    it('sends each motion sample to every peer on the realtime lane with full-precision offsets and velocities', () => {
        expect(toLaneFrameBytes(toIdleMotion())).toBe(328);
        expect(toLaneFrameBytes(toWalkingMotion())).toBe(FIGURES.motion.payloadBytes);
    });

    it('grows the snapshot with hunters and with rounds, up to the four an expedition admits', async () => {
        const sizes: Record<string, readonly [number, number, number]> = {};
        for (const hunters of [1, 2, 4]) {
            for (const rounds of [0, 3, 10]) {
                const state = toExpedition(hunters, rounds);
                const repair = computeRoomEnvelopeSize(await sendSnapshotRepair(state));
                sizes[`${hunters} after ${rounds}`] = [toServerSnapshotBytes(state), repair.payloadBytes, repair.envelopeBytes];
            }
        }

        expect(sizes).toEqual({
            '1 after 0': [3_695, 3_892, 5_527],
            '1 after 3': [8_301, 8_498, 10_677],
            '1 after 10': [16_946, 17_143, 20_410],
            '2 after 0': [4_037, 4_234, 5_915],
            '2 after 3': [10_333, 10_530, 12_957],
            '2 after 10': [17_426, 17_623, 20_924],
            '4 after 0': [4_756, 4_953, 6_726],
            '4 after 3': [
                FIGURES.serverSnapshot.payloadBytes,
                FIGURES.snapshotRepair.payloadBytes,
                FIGURES.snapshotRepair.envelopeBytes
            ],
            '4 after 10': [19_583, 19_780, 23_275]
        });
    });

    it('sends a command to the server as a receipted WS unicast', async () => {
        const keeper = await sendCommand(toCommand(0, { kind: 'take-keeper' }));
        const move = await sendCommand(
            toCommand(0, { kind: 'submit-action', ...toRelicPlannedRound(createExpedition()), action: { kind: 'move', targetRoomId: 'treasure' } })
        );

        expect(keeper.targets).toEqual({ mode: 'unicast', toPeerId: SERVER_PEER_ID, groupRef: ROOM_REF });
        expect(computeRoomEnvelopeSize(keeper)).toEqual({ payloadBytes: 117, envelopeBytes: 1_036 });
        expect(computeRoomEnvelopeSize(move)).toEqual(FIGURES.command);
    });

    it('publishes the hunter\'s recorded action and the resolved round from the server', () => {
        let before = toExpedition(4, 3);
        const search: RelicCommandDraft = { kind: 'submit-action', ...toRelicPlannedRound(before), action: { kind: 'search' } };
        for (const index of [0, 1, 2]) {
            before = applyCommand(before, index, search, NOW - 1_000 + index);
        }
        const after = applyCommand(before, 3, search, NOW);
        const sender = { clientId: SESSION_IDS[3]!, playerId: SESSION_IDS[3]! };
        const hunter = toRelicActionRecordedEvent(before, toCommand(3, search), sender);
        const transition = toRelicRoundTransitionEvent(before, after);

        expect(transition?.transition).toBe('round-resolved');
        expect(toLaneFrameBytes(hunter)).toBe(FIGURES.hunterEvent.payloadBytes);
        expect(toLaneFrameBytes(transition)).toBe(FIGURES.roundTransition.payloadBytes);
    });
});
