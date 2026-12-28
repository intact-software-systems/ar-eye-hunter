import type { WebSocketTicketBackoffState } from '@shared-web/browser/auth/websocket-ticket-http-api.ts';
import type {
    RallarDirectorStatus,
    RallarRealtimeLaneHealth,
    RallarRoomSummary,
    RallarRtcDiagnostics,
    RallarRtcStatus,
    RallarWsStatus
} from '@shared-web/browser/rallar.ts';
import type { RallarGameHostAppointResult } from '@shared-web/game/director/rallar-game-director-appointment-contracts.ts';
import type { RallarGameDiagnostics } from '@shared-web/game/mod.ts';
import type { ALReceiptMode } from '@shared/al-contracts/al-policy.ts';
import type { ALDeliveryState } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { AuthSessionStorageKind } from '@shared/api/auth.ts';
import type { GroupDirectoryListing } from '@shared/api/group-directory/group-directory-listing.ts';
import type { GroupDirectoryEntry, GroupDirectoryOrder } from '@shared/api/group-directory/group-directory-types.ts';
import type { GroupJoinMode, GroupSnapshot } from '@shared/api/group-types.ts';
import type { ArenaSceneState } from '../scene/arena-scene-state.ts';
import type { useArenaTournament } from '../tournament/use-arena-tournament.ts';
import type { ArenaDirectorRelease } from './match/hand-over-arena-director.ts';
import type { ArenaMatchStart } from './state/use-arena-match-start-state.ts';

import type {
    ArenaEvent,
    ArenaMatchDurationMs,
    ArenaRecentTotals,
    ArenaSnapshot,
    PickupAccepted,
    PickupIntent,
    PlayerHitAccepted,
    PlayerHitIntent,
    ShotAccepted,
    ShotIntent
} from '@ar-eye-hunter/arena-contracts.ts';
import type { PlayerHitRefusalReason } from '@ar-eye-hunter/simulation.ts';
import type {
    ArenaMatchLifecycleMessage,
    PlayerPose,
    RemotePlayer,
    RemoteShot,
    RtcLaneStatus
} from '../arena-contracts.ts';
import type { ArenaLinkState, ArenaPresenceNotice } from '../squad-link.ts';

/** The tab stays disconnected until its player reconnects it: another tab took the connection, or rejoining failed. */
export type ArenaDisconnection = 'replaced' | 'rejoin-failed';
/** `rejoining` keeps the arena on screen while the tab, hidden or offline until now, connects to it again. */
export type ArenaConnectionState =
    | 'signed-out'
    | 'connecting'
    | 'connected'
    | 'error'
    | 'rejoining'
    | ArenaDisconnection;
export type ArenaAiStatus =
    | 'idle'
    | 'generating'
    | 'loading model'
    | 'webllm'
    | 'accepted'
    | 'error'
    | 'unavailable';

export type DirectorAttemptSource = 'manual' | 'auto';

export interface CapabilityDelivery {
    readonly state: 'pending' | 'confirmed' | 'failed' | 'expired' | 'superseded' | 'cancelled' | 'unobservable';
    readonly evidence: ALDeliveryState;
    readonly reason: string | undefined;
}

/** The logical receipt of the latest match lifecycle output this director published. */
export interface MatchDelivery {
    readonly output: ArenaMatchLifecycleMessage['kind'];
    readonly state: ALDeliveryState;
    /** Undefined until the first receipt settles. */
    readonly receiptMode: ALReceiptMode | undefined;
    readonly expectedRecipientPeerIds: readonly string[];
    readonly confirmedRecipientPeerIds: readonly string[];
    readonly reason: string | undefined;
}

interface IdleDirectorAttempt {
    readonly status: 'idle';
    readonly source?: never;
    readonly startedAtEpochMs?: never;
    readonly finishedAtEpochMs?: never;
    readonly durationMs?: never;
    readonly reason?: never;
    readonly resultStatus?: never;
    readonly capabilityDelivery?: never;
}

interface PendingDirectorAttempt {
    readonly status: 'pending';
    readonly source: DirectorAttemptSource;
    readonly startedAtEpochMs: number;
    readonly finishedAtEpochMs?: never;
    readonly durationMs?: never;
    readonly reason?: never;
    readonly resultStatus?: never;
    /** Absent when no WS handle was returned, or reporting has not completed. */
    readonly capabilityDelivery: CapabilityDelivery | undefined;
}

export interface FinishedDirectorAttempt {
    readonly status: 'succeeded' | 'not-elected' | 'not-ready' | 'refused' | 'failed';
    readonly source: DirectorAttemptSource;
    readonly startedAtEpochMs: number;
    readonly finishedAtEpochMs: number;
    readonly durationMs: number;
    readonly reason: string | undefined;
    readonly resultStatus: RallarGameHostAppointResult['status'];
    /** Absent when reporting did not return a WS handle. */
    readonly capabilityDelivery: CapabilityDelivery | undefined;
}

export type DirectorAttemptState = IdleDirectorAttempt | PendingDirectorAttempt | FinishedDirectorAttempt;

export interface HttpProbeDiagnostics {
    readonly status: 'idle' | 'ok' | 'error';
    readonly durationMs?: number;
    readonly checkedAtEpochMs?: number;
    readonly reason?: string;
    readonly detail?: string;
}

export interface ArenaTransportDiagnostics {
    readonly refreshedAtEpochMs?: number;
    readonly ws?: RallarWsStatus;
    readonly rtc?: RallarRtcStatus;
    readonly realtimeHealth: readonly RallarRealtimeLaneHealth[];
    readonly rtcDiagnostics?: RallarRtcDiagnostics;
    readonly wsTicketBackoff?: WebSocketTicketBackoffState;
    readonly error?: string;
}

export interface ArenaHttpDiagnostics {
    readonly apiConfig: HttpProbeDiagnostics;
    readonly ice: HttpProbeDiagnostics;
}

/** How many player hits this page has refused while it directed the room, by reason; a reason without any is absent. */
export type PlayerHitRefusals = Readonly<Partial<Record<PlayerHitRefusalReason, number>>>;

export interface ArenaDiagnosticsRefreshOptions {
    readonly includeRtcStats?: boolean;
}

export interface ArenaConnection {
    readonly tournament: ReturnType<typeof useArenaTournament>;
    readonly session?: AuthSession;
    readonly connectionState: ArenaConnectionState;
    readonly error?: string;
    readonly roomId?: string;
    /** A leave is running; the controls that enter or leave an arena at once are disabled meanwhile. */
    readonly leaving: boolean;
    readonly rooms: readonly RallarRoomSummary[];
    readonly openRooms: readonly GroupDirectoryEntry[];
    readonly openRoomsStatus: 'idle' | 'loading' | 'ready' | 'error';
    readonly openRoomsError: string | undefined;
    readonly directoryOrder: GroupDirectoryOrder;
    readonly directorStatus: RallarDirectorStatus;
    readonly rtcLanes: readonly RtcLaneStatus[];
    readonly directorAttempt: DirectorAttemptState;
    /** Undefined until this director publishes a match lifecycle output in the current network generation. */
    readonly matchDelivery: MatchDelivery | undefined;
    readonly gameDiagnostics?: RallarGameDiagnostics;
    readonly transportDiagnostics: ArenaTransportDiagnostics;
    readonly httpDiagnostics: ArenaHttpDiagnostics;
    readonly playerHitRefusals: PlayerHitRefusals;
    readonly linkState: ArenaLinkState;
    readonly presenceNotices: readonly ArenaPresenceNotice[];
    readonly authStorageKind: AuthSessionStorageKind;
    readonly authGeneration: number;
    readonly networkEnabled: boolean;
    readonly spectating: boolean;
    readonly logoutQuiesced: boolean;
    readonly aiStatus: ArenaAiStatus;
    readonly aiError?: string;
    readonly activeEvent?: ArenaEvent;
    readonly arenaSnapshot?: ArenaSnapshot;
    readonly matchStart: ArenaMatchStart;
    readonly remoteEvents: readonly ArenaEvent[];
    readonly remotePlayers: ReadonlyMap<string, RemotePlayer>;
    readonly remoteShots: readonly RemoteShot[];
    readonly remotePlayerHits: readonly PlayerHitAccepted[];
    readonly pickupAcceptances: readonly PickupAccepted[];
    login(username: string, password: string): Promise<void>;
    register(
        username: string,
        password: string,
        displayName?: string
    ): Promise<void>;
    logout(): Promise<void>;
    /** The player's way out of a disconnection; it takes the connection from any other tab of the session. */
    reconnect(): void;
    refreshRooms(): Promise<void>;
    changeDirectoryOrder(order: GroupDirectoryOrder): Promise<void>;
    createArenaRoom(
        joinMode?: GroupJoinMode,
        directoryListing?: GroupDirectoryListing
    ): Promise<GroupSnapshot | undefined>;
    /** Whether the player is in an arena because of it; the page's error says why not. */
    quickJoinArenaRoom(): Promise<boolean>;
    joinRoom(roomId: string): Promise<void>;
    watchRoom(roomId: string): Promise<void>;
    joinAsPlayer(): Promise<void>;
    leaveRoom(): Promise<void>;
    /** Takes the results a guest still read after its seat had ended off the screen. */
    closeResults(): void;
    appointSelfAsDirector(): Promise<void>;
    /**
     * The room's director hands the room over before its page reloads (`hand-over-arena-director.ts`); the signal's
     * abort ends it with the abort's reason.
     */
    handOverDirector(signal: AbortSignal): Promise<ArenaDirectorRelease>;
    refreshDiagnostics(options?: ArenaDiagnosticsRefreshOptions): Promise<void>;
    requestArenaSync(): Promise<void>;
    dismissPresenceNotice(id: string): void;
    dismissMatchStartRefusal(): void;
    sendPose(
        pose: Omit<PlayerPose, 'sessionId' | 'username' | 'color'>,
        recentTotals?: readonly ArenaRecentTotals[]
    ): void;
    sendShot(
        shot: Omit<ShotIntent, 'sessionId' | 'username' | 'color'>,
        accepted: ShotAccepted
    ): void;
    sendPlayerHit(intent: PlayerHitIntent): void;
    sendPickupIntent(intent: PickupIntent): void;
    setRematchReady(ready: boolean): Promise<void>;
    startRematch(): Promise<void>;
    setRematchDuration(durationMs: ArenaMatchDurationMs): Promise<void>;
    startArenaMatch(durationMs: ArenaMatchDurationMs): Promise<void>;
    readonly getArenaSnapshot: () => ArenaSnapshot | undefined;
    readonly publishArenaSnapshot: ArenaSceneState.PublishSnapshot;
}
