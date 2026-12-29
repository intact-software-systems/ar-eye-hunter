import type {
    ArenaEvent,
    ArenaRecentTotals,
    ArenaSnapshot,
    EyeAttackAccepted,
    GAME_PROTOCOL,
    MatchEndedAccepted,
    MatchStartedAccepted,
    MatchStartIntent,
    PickupAccepted,
    PickupIntent,
    PlayerHitAccepted,
    PlayerHitIntent,
    PlayerLoadoutState,
    PlayerVitalsState,
    ShotAccepted,
    ShotIntent,
    Vec3Tuple
} from '@ar-eye-hunter/arena-contracts.ts';
import type { ArenaRematchCommand } from '@ar-eye-hunter/arena-rematch.ts';
import type { AvatarProfile } from './avatarProfile.ts';
export const GAME_LANE_ID = 'realtime';
export const GAME_MOTION_LANE_ID = 'motion';
export const GAME_COMBAT_LANE_ID = 'combat';
export const GAME_FX_LANE_ID = 'fx';
export const GAME_AI_LANE_ID = 'ai-events';
export const GAME_ROOM_NAME = 'AR Eye Hunter Arena';
/** The most players in an arena that a player creates or schedules; watchers have places of their own (D1465). */
export const ARENA_PLAYER_LIMIT = 16;
export const GAME_DIRECTOR_TOPIC_ID = 'room.ar-eye-hunter.director';
export const GAME_AI_TOPIC_ID = 'room.ar-eye-hunter.ai-director';
export const GAME_AI_PROPOSAL_TYPE_ID = 'ar-eye-hunter.ai-director.proposal.v1';
export const GAME_AI_ACCEPTED_TYPE_ID = 'ar-eye-hunter.ai-director.accepted.v1';

export interface PlayerPose {
    readonly sessionId: string;
    readonly username: string;
    readonly color: string;
    readonly avatarProfile?: AvatarProfile;
    readonly position: Vec3Tuple;
    readonly rotation: Vec3Tuple;
    readonly velocity?: Vec3Tuple;
    readonly angularVelocity?: Vec3Tuple;
    readonly score: number;
    readonly combo?: number;
    readonly overdrive?: number;
    readonly vitals?: PlayerVitalsState;
    readonly loadout?: PlayerLoadoutState;
    readonly seq: number;
    readonly sentAtEpochMs: number;
}

export interface AiDirectorProposalValue {
    readonly event: Omit<ArenaEvent, 'id' | 'startsAtEpochMs' | 'expiresAtEpochMs' | 'revision' | 'source'>;
    readonly urgency: 'low' | 'medium' | 'high';
    readonly reason: string;
}

export interface AiDirectorProposal {
    readonly generationId: string;
    readonly dedupeKey: string;
    readonly baseStateRevision: string;
    readonly value: AiDirectorProposalValue;
    readonly accepted: boolean;
    readonly sentAtEpochMs: number;
}

export interface RtcLaneStatus {
    readonly laneId: string;
    readonly status: 'idle' | 'open' | 'partial' | 'closed' | 'unavailable';
    readonly readyPeers: number;
    readonly notReadyPeers: number;
}

export type GameRealtimeMessage =
    | Readonly<{
        protocol: typeof GAME_PROTOCOL;
        kind: 'player-pose';
        pose: PlayerPose;
    }>
    | Readonly<{
        protocol: typeof GAME_PROTOCOL;
        kind: 'player-pose-intent';
        pose: PlayerPose;
        /** For the host alone, and present only while its running match awaits this player's start values. */
        recentTotals?: readonly ArenaRecentTotals[];
    }>
    | Readonly<{
        protocol: typeof GAME_PROTOCOL;
        kind: 'director-shot-accepted';
        accepted: ShotAccepted;
    }>
    | Readonly<{
        protocol: typeof GAME_PROTOCOL;
        kind: 'player-hit-intent';
        intent: PlayerHitIntent;
    }>
    | Readonly<{
        protocol: typeof GAME_PROTOCOL;
        kind: 'pickup-intent';
        intent: PickupIntent;
    }>
    | Readonly<{
        protocol: typeof GAME_PROTOCOL;
        kind: 'director-pickup-accepted';
        accepted: PickupAccepted;
    }>
    | Readonly<{
        protocol: typeof GAME_PROTOCOL;
        kind: 'match-rematch-intent';
        command: ArenaRematchCommand;
    }>
    | Readonly<{
        protocol: typeof GAME_PROTOCOL;
        kind: 'match-start-intent';
        intent: MatchStartIntent;
    }>
    | Readonly<{
        protocol: typeof GAME_PROTOCOL;
        kind: 'director-rematch-refused';
        sessionId: string;
        completedGameId: string;
        message: string;
    }>
    | Readonly<{
        protocol: typeof GAME_PROTOCOL;
        kind: 'director-match-started';
        accepted: MatchStartedAccepted;
    }>
    | Readonly<{
        protocol: typeof GAME_PROTOCOL;
        kind: 'director-match-ended';
        accepted: MatchEndedAccepted;
    }>
    | Readonly<{
        protocol: typeof GAME_PROTOCOL;
        kind: 'director-pose-frame';
        poses: readonly PlayerPose[];
    }>
    | Readonly<{
        /** The shots and judged hits a director collected in one tick (`ArenaCombatTick`), hits in the order judged. */
        protocol: typeof GAME_PROTOCOL;
        kind: 'director-combat-tick';
        shots: readonly ShotAccepted[];
        hits: readonly PlayerHitAccepted[];
        /** The enemies' hits; absent when the tick has none. */
        eyeHits?: readonly EyeAttackAccepted[];
    }>
    | Readonly<{
        protocol: typeof GAME_PROTOCOL;
        kind: 'arena-event';
        event: ArenaEvent;
    }>
    | Readonly<{
        /**
         * A director's call for the arena each player page holds (D1116 Q9): before it hands its room over, and once
         * it becomes the room's director.
         */
        protocol: typeof GAME_PROTOCOL;
        kind: 'director-hand-over-offer';
        offerId: string;
    }>
    | Readonly<{
        /** A player page's answer to the offer: the arena it holds, `null` when it holds none of the room's. */
        protocol: typeof GAME_PROTOCOL;
        kind: 'player-hand-over-answer';
        sessionId: string;
        offerId: string;
        snapshot: ArenaSnapshot | null;
    }>;

export type ArenaCombatTickMessage = Extract<GameRealtimeMessage, Readonly<{ kind: 'director-combat-tick'; }>>;

export type ArenaHandOverAnswer = Extract<GameRealtimeMessage, Readonly<{ kind: 'player-hand-over-answer'; }>>;

export type ArenaMatchLifecycleMessage = Extract<
    GameRealtimeMessage,
    Readonly<{ kind: 'director-match-started' | 'director-match-ended'; }>
>;

export type ArenaDirectorPoseFrame = Extract<GameRealtimeMessage, Readonly<{ kind: 'director-pose-frame'; }>>;

export interface RemotePlayer {
    readonly pose: PlayerPose;
    /** On this page's elapsed time, for how long ago it was and to draw the player by. */
    readonly lastSeenMonotonicMs: number;
}

export interface RemoteShot {
    readonly id: string;
    readonly accepted: ShotAccepted;
    readonly receivedAtEpochMs: number;
}
