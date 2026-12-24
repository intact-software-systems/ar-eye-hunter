import { DEFAULT_REALTIME_DATA_CHANNEL_LANE } from '@shared-web/browser/rallar-realtime.ts';
import {
    createRallarGameLanePresets,
    createRallarGameMatch,
    type RallarGameEnvelopeListener,
    type RallarGameHostCapability,
    type RallarGameLaneIds,
    type RallarGameMatchHandle,
    type RallarGameRallarFacade
} from '@shared-web/game/mod.ts';
import type { ALPublicationPolicy } from '@shared/al-contracts/publication/al-publication-policy.ts';
import type { RtcDataChannelLaneConfig } from '@shared/services/web-rtc-connection-service.ts';

import { GAME_PROTOCOL, type ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import {
    GAME_AI_LANE_ID,
    GAME_COMBAT_LANE_ID,
    GAME_DIRECTOR_TOPIC_ID,
    GAME_FX_LANE_ID,
    GAME_MOTION_LANE_ID,
    type ArenaDirectorPoseFrame,
    type GameRealtimeMessage
} from './arena-contracts.ts';

export const GAME_SNAPSHOT_LANE_ID = 'arena-snapshot';

export const ARENA_RALLAR_GAME_LANE_IDS: RallarGameLaneIds = {
    input: GAME_MOTION_LANE_ID,
    intent: GAME_COMBAT_LANE_ID,
    snapshot: GAME_SNAPSHOT_LANE_ID,
    metrics: GAME_FX_LANE_ID,
    replication: GAME_AI_LANE_ID
};

export const ARENA_RALLAR_GAME_DATA_CHANNEL_LANES: readonly RtcDataChannelLaneConfig[] = [
    DEFAULT_REALTIME_DATA_CHANNEL_LANE,
    ...createRallarGameLanePresets({
        laneIds: ARENA_RALLAR_GAME_LANE_IDS,
        inputMaxQueueItems: 8,
        intentMaxQueueItems: 32,
        snapshotMaxQueueItems: 8,
        metricsMaxQueueItems: 24,
        replicationMaxQueueItems: 16
    })
];

/** One pose frame a tick: the newest replaces one not yet sent, and one frame leaves at a time. */
export const ARENA_POSE_FRAME_PUBLICATION: ALPublicationPolicy = {
    cadenceMs: 100,
    retainNewest: 1,
    drain: { messages: 1, bytes: 65_536 }
};

export type ArenaRallarGameMatchHandle = RallarGameMatchHandle<
    GameRealtimeMessage,
    GameRealtimeMessage,
    ArenaSnapshot,
    GameRealtimeMessage,
    GameRealtimeMessage,
    ArenaDirectorPoseFrame
>;

export interface ArenaRallarGameMatchConfig {
    readonly rallar: RallarGameRallarFacade;
    /** The match clock: the election of a director reads the time every page of the arena shares. */
    readonly nowEpochMs: () => number;
    readonly roomId?: string;
    readonly readSnapshot: () => ArenaSnapshot | undefined;
    readonly onPresence?: RallarGameEnvelopeListener<GameRealtimeMessage>;
    readonly onInput?: RallarGameEnvelopeListener<GameRealtimeMessage>;
    readonly onIntent?: RallarGameEnvelopeListener<GameRealtimeMessage>;
    readonly onSnapshot?: RallarGameEnvelopeListener<ArenaSnapshot>;
    readonly onEvent?: RallarGameEnvelopeListener<GameRealtimeMessage>;
    readonly onLive?: RallarGameEnvelopeListener<ArenaDirectorPoseFrame>;
    readonly onSyncRequest?: RallarGameEnvelopeListener<object>;
}

export function createArenaRallarGameMatch(
    config: ArenaRallarGameMatchConfig
): ArenaRallarGameMatchHandle {
    return createRallarGameMatch<
        GameRealtimeMessage,
        GameRealtimeMessage,
        ArenaSnapshot,
        GameRealtimeMessage,
        GameRealtimeMessage,
        ArenaDirectorPoseFrame
    >({
        rallar: config.rallar,
        nowEpochMs: config.nowEpochMs,
        protocol: GAME_PROTOCOL,
        topicId: GAME_DIRECTOR_TOPIC_ID,
        roomId: config.roomId,
        roomRef: config.rallar.rooms.state().currentRoomRef,
        laneIds: ARENA_RALLAR_GAME_LANE_IDS,
        readCapability: () => readArenaHostCapability(config.rallar),
        readSnapshot: config.readSnapshot,
        autoSnapshotIntervalMs: false,
        onPresence: config.onPresence,
        onInput: config.onInput,
        onIntent: config.onIntent,
        onSnapshot: config.onSnapshot,
        onEvent: config.onEvent,
        livePublication: ARENA_POSE_FRAME_PUBLICATION,
        onLive: config.onLive,
        onSyncRequest: config.onSyncRequest
    });
}

export function isArenaPoseIntentFromSender(
    message: GameRealtimeMessage,
    senderId: string
): message is Extract<GameRealtimeMessage, { kind: 'player-pose-intent'; }> {
    return message.protocol === GAME_PROTOCOL &&
        message.kind === 'player-pose-intent' &&
        message.pose.sessionId === senderId;
}

export function isArenaShotIntentFromSender(
    message: GameRealtimeMessage,
    senderId: string
): message is Extract<GameRealtimeMessage, { kind: 'player-shot-intent'; }> {
    return message.protocol === GAME_PROTOCOL &&
        message.kind === 'player-shot-intent' &&
        message.shot.sessionId === senderId;
}

export function isArenaAcceptedShotFromSender(
    message: GameRealtimeMessage,
    senderId: string
): message is Extract<GameRealtimeMessage, { kind: 'director-shot-accepted'; }> {
    return message.protocol === GAME_PROTOCOL &&
        message.kind === 'director-shot-accepted' &&
        message.accepted.shot.sessionId === senderId;
}

export function isArenaPlayerHitIntentFromSender(
    message: GameRealtimeMessage,
    senderId: string
): message is Extract<GameRealtimeMessage, { kind: 'player-hit-intent'; }> {
    return message.protocol === GAME_PROTOCOL &&
        message.kind === 'player-hit-intent' &&
        message.intent.shot.sessionId === senderId;
}

export function isArenaPickupIntentFromSender(
    message: GameRealtimeMessage,
    senderId: string
): message is Extract<GameRealtimeMessage, { kind: 'pickup-intent'; }> {
    return message.protocol === GAME_PROTOCOL &&
        message.kind === 'pickup-intent' &&
        message.intent.sessionId === senderId;
}

export function isArenaMatchStartIntentFromSender(
    message: GameRealtimeMessage,
    senderId: string
): message is Extract<GameRealtimeMessage, { kind: 'match-start-intent'; }> {
    return message.protocol === GAME_PROTOCOL &&
        message.kind === 'match-start-intent' &&
        message.intent.directorSessionId === senderId;
}

function readArenaHostCapability(
    rallar: RallarGameRallarFacade
): Omit<RallarGameHostCapability, 'peerId' | 'reportedAtEpochMs'> {
    return {
        canHost:
            rallar.rooms.state().currentRoom?.members.some((member) =>
                member.principalId === rallar.session()?.clientId && member.status === 'active' &&
                member.role !== 'spectator'
            ) ?? false,
        hardwareConcurrency: navigator.hardwareConcurrency,
        isMobile: matchMedia('(pointer: coarse)').matches,
        scoreBias: document.visibilityState === 'visible' ? 20 : -20
    };
}
