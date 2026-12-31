import type { Vector3 } from '@babylonjs/core/Maths/math.vector.js';

import type { RelicPublicSnapshot } from '@relic-hunters/mod.ts';
import {
    rallar,
    type RallarRealtimeMessage,
    type RallarRoomRealtimeSendResult,
    type RallarRoomRealtimeSendStatus
} from '@shared-web/browser/rallar.ts';
import {
    isRallarGamePlayer,
    readRallarGameSessionParticipation
} from '@shared-web/game/match/rallar-game-participation.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import {
    RallarMotion,
    type RallarMotionAdaptiveDelay,
    type RallarMotionBuffer,
    type RallarMotionEstimate,
    type RallarMotionEstimateMode,
    type RallarMotionKinematicsEstimator,
    type RallarMotionSample,
    type RallarMotionSendGate,
    type RallarMotionVec3
} from '@shared/rallar-motion/mod.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    RELIC_MOTION_DEFAULT_DELAY_MS,
    RELIC_MOTION_FORCE_SEND_AFTER_MS,
    RELIC_MOTION_IDLE_CADENCE_MS,
    RELIC_MOTION_MAX_DELAY_MS,
    RELIC_MOTION_MAX_EXTRAPOLATION_MS,
    RELIC_MOTION_MIN_DELAY_MS,
    RELIC_MOTION_MIN_POSITION_DELTA,
    RELIC_MOTION_MIN_ROTATION_DELTA,
    RELIC_MOTION_SEND_CADENCE_MS
} from './motionTuning.ts';
import { facilityRoomPosition } from './relic-scene-model.ts';

const POS_MAX_AGE_MS = 2500;
export const RELIC_MOTION_PROTOCOL = 'relic.motion.v2';
export const RELIC_MOTION_LANE_ID = 'realtime';
export const RELIC_MOTION_OPEN_TIMEOUT_MS = 500;
const RELIC_MOTION_FIRST_WAIT_TIMEOUT_MS = 1000;
export const RELIC_MOTION_MAX_AGE_MS = 180;

export type RelicMotionPhase = 'idle' | 'walk' | 'sprint' | 'inspect';

export interface RelicMotionPayload {
    readonly protocol: typeof RELIC_MOTION_PROTOCOL;
    readonly version: 2;
    readonly kind: 'relic-motion';
    readonly roomRef: GroupRef;
    readonly pid: string;
    readonly roomId: string;
    readonly seq: number;
    readonly y: number;
    readonly ox: number;
    readonly oz: number;
    readonly r: number;
    readonly vx?: number;
    readonly vy?: number;
    readonly vz?: number;
    readonly vr?: number;
    readonly phase: RelicMotionPhase;
    readonly sentAtEpochMs: number;
}

export interface RelicMotionMetadata {
    readonly roomId: string;
    readonly senderPeerId: string;
    readonly playerId: string;
    readonly sentAtEpochMs: number;
    readonly phase: RelicMotionPhase;
}

export interface RelicMotionDiagnostics {
    laneId: typeof RELIC_MOTION_LANE_ID;
    laneReady: boolean;
    readyPeerCount: number;
    lastReadyWaitStatus?: string;
    lastSendStatus?: RallarRoomRealtimeSendStatus;
    lastSendReason?: string;
    lastSampleAgeMs?: number;
    lastEstimateMode?: RallarMotionEstimateMode;
    lastConfidence?: number;
    acceptedSamples: number;
    staleSamples: number;
    duplicateSamples: number;
    droppedSamples: number;
}

export interface RelicMotionRuntimeState {
    buffer: RallarMotionBuffer<RelicMotionMetadata>;
    adaptiveDelay: RallarMotionAdaptiveDelay;
    sendGate: RallarMotionSendGate;
    kinematics: RallarMotionKinematicsEstimator;
    seq: { value: number; };
    laneReady: { value: boolean; };
    diagnostics: RelicMotionDiagnostics;
}

export interface RelicScenePositionRuntime {
    readonly snapshot: { value?: RelicPublicSnapshot; };
    readonly localPlayerId: { value?: string; };
    readonly rtcReady: { value: boolean; };
    readonly roamOffset: Vector3;
    readonly cameraYaw: { value: number; };
    readonly motionPhase: { value: RelicMotionPhase; };
    readonly motion: RelicMotionRuntimeState;
}

export interface RelicMotionMessageInput {
    readonly runtime: RelicScenePositionRuntime;
    readonly payload: unknown;
    readonly senderPeerId: string;
    readonly receivedAtEpochMs: number;
}

interface RelicLocalMotionSample {
    readonly roomRef: GroupRef;
    readonly playerId: string;
    readonly playerRoomId: string;
    readonly nowEpochMs: number;
    readonly position: RallarMotionVec3;
    readonly rotation: RallarMotionVec3;
}

interface RelicReceivedMotionSampleInput {
    readonly payload: RelicMotionPayload;
    readonly position: RallarMotionVec3;
    readonly senderPeerId: string;
    readonly receivedAtEpochMs: number;
}

interface WriteRelicLocalMotionInput {
    readonly runtime: RelicScenePositionRuntime;
    readonly sample: RelicLocalMotionSample;
    readonly seq: number;
    readonly velocity: RallarMotionVec3 | undefined;
    readonly angularVelocity: RallarMotionVec3 | undefined;
}

export function createRelicMotionState(): RelicMotionRuntimeState {
    const adaptiveDelay = RallarMotion.createAdaptiveDelay({
        defaultDelayMs: RELIC_MOTION_DEFAULT_DELAY_MS,
        minDelayMs: RELIC_MOTION_MIN_DELAY_MS,
        maxDelayMs: RELIC_MOTION_MAX_DELAY_MS
    });
    return {
        adaptiveDelay,
        buffer: RallarMotion.createBuffer<RelicMotionMetadata>({
            readInterpolationDelayMs: adaptiveDelay.currentDelayMs,
            maxExtrapolationMs: RELIC_MOTION_MAX_EXTRAPOLATION_MS,
            interpolationMode: 'hermite',
            rotationWrap: { period: Math.PI * 2 },
            discontinuity: { enabled: true, maxPositionDelta: 4.5 }
        }),
        sendGate: RallarMotion.createSendGate({
            cadenceMs: RELIC_MOTION_SEND_CADENCE_MS,
            idleCadenceMs: RELIC_MOTION_IDLE_CADENCE_MS,
            minPositionDelta: RELIC_MOTION_MIN_POSITION_DELTA,
            minRotationDelta: RELIC_MOTION_MIN_ROTATION_DELTA,
            forceSendAfterMs: RELIC_MOTION_FORCE_SEND_AFTER_MS,
            rotationWrap: { period: Math.PI * 2 }
        }),
        kinematics: RallarMotion.createKinematicsEstimator({
            smoothingAlpha: 0.45,
            rotationWrap: { period: Math.PI * 2 }
        }),
        seq: { value: 0 },
        laneReady: { value: false },
        diagnostics: {
            laneId: RELIC_MOTION_LANE_ID,
            laneReady: false,
            readyPeerCount: 0,
            acceptedSamples: 0,
            staleSamples: 0,
            duplicateSamples: 0,
            droppedSamples: 0
        }
    };
}

export function subscribeRelicScenePositionUpdates(
    runtime: RelicScenePositionRuntime
): () => void {
    return rallar.realtime.onJson<RelicMotionPayload>(
        RELIC_MOTION_LANE_ID,
        (message) => {
            applyRelicMotionMessage(runtime, message);
        }
    );
}

function applyRelicMotionMessage(
    runtime: RelicScenePositionRuntime,
    message: RallarRealtimeMessage<RelicMotionPayload>
): boolean {
    return applyRelicMotionPayload({
        runtime,
        payload: message.data,
        senderPeerId: message.peerId,
        receivedAtEpochMs: message.receivedAtEpochMs
    });
}

export function applyRelicMotionPayload(
    { runtime, payload, senderPeerId, receivedAtEpochMs }: RelicMotionMessageInput
): boolean {
    const roomState = rallar.rooms.state();
    const currentRoomRef = roomState.currentRoomRef;
    if (
        !isRelicMotionPayload(payload) || !currentRoomRef ||
        !isSameGroupRef(payload.roomRef, currentRoomRef) ||
        runtime.snapshot.value?.roomId !== currentRoomRef.groupId
    ) {
        return false;
    }
    const sender = readRallarGameSessionParticipation(roomState.currentRoom, senderPeerId, rallar);
    if (
        !isRallarGamePlayer(sender) || payload.pid !== senderPeerId ||
        payload.pid === runtime.localPlayerId.value
    ) {
        return false;
    }

    const snapshot = runtime.snapshot.value;
    const player = snapshot?.players.find((candidate) => candidate.playerId === payload.pid);
    if (!snapshot || !player || player.escaped || player.defeated || player.roomId !== payload.roomId) {
        runtime.motion.buffer.remove(payload.pid);
        runtime.motion.kinematics.remove(payload.pid);
        return false;
    }

    const position = resolveRelicMotionPosition(payload, snapshot);
    if (!position) {
        return false;
    }

    const sample = toRelicReceivedMotionSample({ payload, position, senderPeerId, receivedAtEpochMs });
    const kinematics = runtime.motion.kinematics.push(sample);
    const result = runtime.motion.buffer.push({
        ...sample,
        velocity: sample.velocity ?? kinematics.velocity,
        angularVelocity: sample.angularVelocity ?? kinematics.angularVelocity
    });

    runtime.motion.adaptiveDelay.pushObservedAt(receivedAtEpochMs);
    updatePushDiagnostics(runtime.motion.diagnostics, result.status, result.droppedSampleCount);
    runtime.motion.diagnostics.lastSampleAgeMs = 0;
    return result.status === 'accepted';
}

export function isRelicMotionPayload(payload: unknown): payload is RelicMotionPayload {
    if (!isApiJsonObject(payload)) {
        return false;
    }
    return payload.protocol === RELIC_MOTION_PROTOCOL &&
        payload.version === 2 &&
        isApiJsonObject(payload.roomRef) &&
        typeof payload.roomRef.applicationId === 'string' &&
        payload.roomRef.applicationId.length > 0 &&
        typeof payload.roomRef.workspaceId === 'string' &&
        typeof payload.roomRef.groupId === 'string' &&
        payload.roomRef.groupId.length > 0 &&
        payload.kind === 'relic-motion' &&
        typeof payload.pid === 'string' &&
        payload.pid.length > 0 &&
        typeof payload.roomId === 'string' &&
        payload.roomId.length > 0 &&
        Number.isSafeInteger(payload.seq) &&
        isFiniteNumber(payload.y) &&
        isFiniteNumber(payload.ox) &&
        isFiniteNumber(payload.oz) &&
        isFiniteNumber(payload.r) &&
        isFiniteNumber(payload.sentAtEpochMs) &&
        isRelicMotionPhase(payload.phase) &&
        optionalFinite(payload.vx) &&
        optionalFinite(payload.vy) &&
        optionalFinite(payload.vz) &&
        optionalFinite(payload.vr);
}

function toRelicReceivedMotionSample(
    { payload, position, senderPeerId, receivedAtEpochMs }: RelicReceivedMotionSampleInput
): RallarMotionSample<RelicMotionMetadata> {
    const rotation: RallarMotionVec3 = [0, payload.r, 0];
    const velocity = vectorIfFinite(payload.vx, payload.vy, payload.vz);
    const angularVelocity: RallarMotionVec3 | undefined = Number.isFinite(payload.vr)
        ? [0, payload.vr ?? 0, 0]
        : undefined;
    return {
        entityId: payload.pid,
        observedAtEpochMs: receivedAtEpochMs,
        position,
        rotation,
        seq: payload.seq,
        metadata: {
            roomId: payload.roomId,
            senderPeerId,
            playerId: payload.pid,
            sentAtEpochMs: payload.sentAtEpochMs,
            phase: payload.phase
        },
        ...(velocity ? { velocity } : {}),
        ...(angularVelocity ? { angularVelocity } : {})
    };
}

export function resolveRelicMotionPosition(
    update: RelicMotionPayload,
    snapshot: RelicPublicSnapshot
): RallarMotionVec3 | undefined {
    const room = snapshot.map.find((candidate) => candidate.id === update.roomId);
    if (!room) {
        return undefined;
    }
    const world = facilityRoomPosition(room);
    return [world.x + update.ox, update.y, world.z + update.oz];
}

export function isRelicMotionEstimateFreshForPlayer(
    estimate: RallarMotionEstimate<RelicMotionMetadata> | undefined,
    playerRoomId: string,
    nowEpochMs: number
): estimate is RallarMotionEstimate<RelicMotionMetadata> {
    return !!estimate &&
        estimate.metadata?.roomId === playerRoomId &&
        nowEpochMs - estimate.observedAtEpochMs < POS_MAX_AGE_MS;
}

export async function broadcastLocalPosition(
    runtime: RelicScenePositionRuntime
): Promise<void> {
    if (!runtime.rtcReady.value) {
        return;
    }
    if (rallar.rooms.state().currentRoom?.group.transportState === 'halted') {
        recordHaltedRelicMotion(runtime);
        return;
    }
    const nowEpochMs = Date.now();
    const sample = resolveRelicLocalMotionSample(runtime, nowEpochMs);
    if (!sample) {
        return;
    }
    const sampleForGate = { position: sample.position, rotation: sample.rotation };
    const decision = runtime.motion.sendGate.check(sampleForGate, nowEpochMs);
    runtime.motion.diagnostics.lastSendReason = decision.reason;
    if (!decision.shouldSend) {
        return;
    }

    const seq = runtime.motion.seq.value + 1;
    runtime.motion.seq.value = seq;
    const localSample = {
        entityId: sample.playerId,
        observedAtEpochMs: nowEpochMs,
        position: sample.position,
        rotation: sample.rotation,
        seq
    };
    const kinematics = runtime.motion.kinematics.push(localSample);
    // The send can wait for a peer, and one that is open has it at once, so the frames meanwhile must not send it again.
    runtime.motion.sendGate.recordSent(sampleForGate, nowEpochMs);
    try {
        const result = await writeRelicLocalMotion({
            runtime,
            sample,
            seq,
            velocity: kinematics.velocity,
            angularVelocity: kinematics.angularVelocity
        });
        const sent = result.status === 'sent' || result.status === 'partial';
        runtime.motion.laneReady.value = sent;
        runtime.motion.diagnostics.laneReady = sent;
        runtime.motion.diagnostics.readyPeerCount = result.peerIds.length;
        runtime.motion.diagnostics.lastReadyWaitStatus = result.readiness?.status ?? result.transportStatus?.rtc.state;
        runtime.motion.diagnostics.lastSendStatus = result.status;
        runtime.motion.diagnostics.lastSendReason = result.reason ?? decision.reason;
        if (!sent) {
            runtime.motion.sendGate.reset();
        }
    }
    catch (error) {
        runtime.motion.sendGate.reset();
        runtime.motion.laneReady.value = false;
        runtime.motion.diagnostics.laneReady = false;
        runtime.motion.diagnostics.readyPeerCount = 0;
        runtime.motion.diagnostics.lastSendStatus = 'failed';
        runtime.motion.diagnostics.lastSendReason = toError(error).message;
    }
}

function recordHaltedRelicMotion(runtime: RelicScenePositionRuntime): void {
    runtime.motion.laneReady.value = false;
    runtime.motion.diagnostics.laneReady = false;
    runtime.motion.diagnostics.readyPeerCount = 0;
    runtime.motion.diagnostics.lastSendStatus = 'halted';
    runtime.motion.diagnostics.lastSendReason = 'Room transport is halted by authoritative group state.';
}

function resolveRelicLocalMotionSample(
    runtime: RelicScenePositionRuntime,
    nowEpochMs: number
): RelicLocalMotionSample | undefined {
    const snapshot = runtime.snapshot.value;
    const roomState = rallar.rooms.state();
    const roomRef = roomState.currentRoomRef;
    const localPlayerId = runtime.localPlayerId.value;
    const localPlayer = snapshot?.players.find((player) => player.playerId === localPlayerId);
    const local = readRallarGameSessionParticipation(roomState.currentRoom, localPlayerId, rallar);
    if (
        !snapshot || !roomRef || roomRef.groupId !== snapshot.roomId ||
        !localPlayer || localPlayer.escaped || localPlayer.defeated ||
        !isRallarGamePlayer(local)
    ) {
        return undefined;
    }
    const room = snapshot.map.find((candidate) => candidate.id === localPlayer.roomId);
    if (!room) {
        return undefined;
    }
    const world = facilityRoomPosition(room);
    return {
        roomRef,
        playerId: localPlayer.playerId,
        playerRoomId: room.id,
        nowEpochMs,
        position: [world.x + runtime.roamOffset.x, 0.65, world.z + runtime.roamOffset.z],
        rotation: [0, runtime.cameraYaw.value, 0]
    };
}

async function writeRelicLocalMotion(
    input: WriteRelicLocalMotionInput
): Promise<RallarRoomRealtimeSendResult> {
    const { runtime, sample, seq, velocity, angularVelocity } = input;
    return await rallar.realtime.room<RelicMotionPayload>({
        laneId: RELIC_MOTION_LANE_ID,
        roomRef: sample.roomRef,
        openTimeoutMs: RELIC_MOTION_OPEN_TIMEOUT_MS,
        waitTimeoutMs: RELIC_MOTION_FIRST_WAIT_TIMEOUT_MS
    }).send({
        protocol: RELIC_MOTION_PROTOCOL,
        version: 2,
        roomRef: sample.roomRef,
        kind: 'relic-motion',
        pid: sample.playerId,
        roomId: sample.playerRoomId,
        seq,
        y: sample.position[1],
        ox: runtime.roamOffset.x,
        oz: runtime.roamOffset.z,
        r: runtime.cameraYaw.value,
        phase: runtime.motionPhase.value,
        sentAtEpochMs: sample.nowEpochMs,
        ...(velocity ? { vx: velocity[0], vy: velocity[1], vz: velocity[2] } : {}),
        ...(angularVelocity ? { vr: angularVelocity[1] } : {})
    }, {
        key: `relic-motion:${sample.playerId}`,
        maxAgeMs: RELIC_MOTION_MAX_AGE_MS
    });
}

function updatePushDiagnostics(
    diagnostics: RelicMotionDiagnostics,
    status: 'accepted' | 'duplicate-seq' | 'stale-seq' | 'dropped-old-sample',
    droppedSampleCount: number
): void {
    if (status === 'accepted') {
        diagnostics.acceptedSamples += 1;
    }
    else if (status === 'duplicate-seq') {
        diagnostics.duplicateSamples += 1;
    }
    else if (status === 'stale-seq') {
        diagnostics.staleSamples += 1;
    }
    else {
        diagnostics.droppedSamples += 1;
    }
    diagnostics.droppedSamples += droppedSampleCount;
}

function isRelicMotionPhase(value: unknown): value is RelicMotionPhase {
    return value === 'idle' ||
        value === 'walk' ||
        value === 'sprint' ||
        value === 'inspect';
}

function vectorIfFinite(
    x: number | undefined,
    y: number | undefined,
    z: number | undefined
): RallarMotionVec3 | undefined {
    if (isFiniteNumber(x) && isFiniteNumber(y) && isFiniteNumber(z)) {
        return [x, y, z];
    }
    return undefined;
}

function optionalFinite(value: unknown): boolean {
    return value === undefined || isFiniteNumber(value);
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}
