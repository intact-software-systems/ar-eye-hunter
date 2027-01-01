import type {
    RallarDirectorIntentLifetime,
    RallarDirectorOutputOptions,
    RallarDirectorRelayClaim,
    RallarFacade,
    RallarRoomState,
    RallarUnsubscribe
} from '@shared-web/browser/rallar.ts';
import type { ALPublicationPolicy } from '@shared/al-contracts/publication/al-publication-policy.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RallarGameHostCapability, RallarGameHostElectionResult } from '../director/election.ts';
import type {
    RallarGameDirectorAppointmentContext,
    RallarGameDirectorAppointmentEligibility,
    RallarGameDirectorAppointmentPolicy,
    RallarGameHostAppointResult
} from '../director/rallar-game-director-appointment-contracts.ts';
import type { RallarGameEnvelope } from '../envelopes.ts';
import type { RallarGameLaneIds } from '../transport/lanes.ts';
import type { RallarGamePresenceSendOptions } from '../transport/rallar-game-presence-send-options.ts';
import type { RallarGameSendResult } from '../transport/rallar-game-send-result.ts';
import type { RallarGameDiagnostics } from './diagnostics.ts';
import type { RallarGameLaneReadyOptions, RallarGamePeerReadiness } from './rallar-game-match-egress-contracts.ts';
import type { RallarGameMatchStatus, RallarGameStatusListener } from './rallar-game-match-status.ts';

export type RallarGameRallarFacade = Pick<
    RallarFacade,
    | 'deadlineAfter'
    | 'session'
    | 'subscriptions'
    | 'rooms'
    | 'people'
    | 'director'
    | 'rtc'
    | 'realtime'
    | 'messages'
    | 'ws'
>;

export interface RallarGameTypeIds {
    readonly capability: string;
    readonly intent: string;
    readonly event: string;
    readonly snapshot: string;
    readonly syncRequest: string;
    readonly heartbeat: string;
    readonly live: string;
}

export type RallarGameEnvelopeListener<T> = (
    envelope: RallarGameEnvelope<T>
) => void | Promise<void>;

export interface RallarGameMatchConfig<TInput, TIntent, TSnapshot, TEvent, TPresence = TInput, TLive = never> {
    readonly rallar: RallarGameRallarFacade;
    /**
     * The time every page of the match shares, `createRallarGameMatchClock`'s: a page dates its capability reports by it
     * and judges the others' by it, so a device's own clock makes two pages elect different hosts.
     */
    readonly nowEpochMs: () => number;
    readonly protocol: string;
    readonly topicId: string;
    readonly matchId?: string;
    readonly roomId?: string;
    readonly roomRef?: GroupRef;
    readonly laneIds?: Partial<RallarGameLaneIds>;
    readonly typeIds?: Partial<RallarGameTypeIds>;
    readonly heartbeatTtlMs?: number;
    readonly capabilityTtlMs?: number;
    readonly readCapability?: () => Omit<RallarGameHostCapability, 'peerId' | 'reportedAtEpochMs'>;
    readonly resolvePeerIds?: (roomState: RallarRoomState) => readonly string[];
    readonly scoreHost?: (capability: RallarGameHostCapability) => number;
    readonly directorAppointmentPolicy?: RallarGameDirectorAppointmentPolicy;
    readonly canAppointDirector?: (
        context: RallarGameDirectorAppointmentContext
    ) => RallarGameDirectorAppointmentEligibility;
    readonly readSnapshot?: () =>
        | TSnapshot
        | undefined
        | Promise<TSnapshot | undefined>;
    readonly autoSnapshotIntervalMs?: number | false;
    readonly onPresence?: RallarGameEnvelopeListener<TPresence>;
    readonly onInput?: RallarGameEnvelopeListener<TInput>;
    readonly onIntent?: RallarGameEnvelopeListener<TIntent>;
    readonly onSnapshot?: RallarGameEnvelopeListener<TSnapshot>;
    readonly onEvent?: RallarGameEnvelopeListener<TEvent>;
    readonly onSyncRequest?: RallarGameEnvelopeListener<object>;
    /** Paces the director's live values; absent, the match declares no live channel. */
    readonly livePublication?: ALPublicationPolicy;
    /**
     * Receives the fresh director's live values; one no newer than a value already received is dropped. It is called as
     * each value arrives, also while an earlier call has not ended (D1519).
     */
    readonly onLive?: RallarGameEnvelopeListener<TLive>;
}

export interface RallarGameMatchHandle<TInput, TIntent, TSnapshot, TEvent, TPresence = TInput, TLive = never> {
    start(): Promise<RallarGameMatchStatus>;
    stop(): void;
    status(): RallarGameMatchStatus;
    diagnostics(): RallarGameDiagnostics;
    canAppointDirector(): RallarGameDirectorAppointmentEligibility;
    reportCapability(
        capability?: Partial<RallarGameHostCapability>
    ): Promise<RallarGameSendResult>;
    election(): RallarGameHostElectionResult;
    appointIfElected(): Promise<RallarGameHostAppointResult>;
    waitForReadyLanes(
        options?: RallarGameLaneReadyOptions
    ): Promise<RallarGamePeerReadiness>;
    sendInput(input: TInput): Promise<RallarGameSendResult>;
    sendPresence(
        presence: TPresence,
        options?: RallarGamePresenceSendOptions
    ): Promise<RallarGameSendResult>;
    sendIntent(
        intent: TIntent,
        lifetime?: RallarDirectorIntentLifetime | RallarDirectorRelayClaim
    ): Promise<RallarGameSendResult>;
    publishSnapshot(
        snapshot: TSnapshot,
        options?: Readonly<{ reliable?: boolean; }>
    ): Promise<RallarGameSendResult>;
    publishEvent(event: TEvent, options?: RallarDirectorOutputOptions): Promise<RallarGameSendResult>;
    /**
     * The fresh local director's latest live value, staged on the live channel's one stream; `sent` once the
     * publication stage holds it, so a newer value may still replace it before it leaves.
     */
    publishLive(value: TLive): Promise<RallarGameSendResult>;
    requestSync(payload?: object): Promise<RallarGameSendResult>;
    onPresence(listener: RallarGameEnvelopeListener<TPresence>): RallarUnsubscribe;
    onStatus(listener: RallarGameStatusListener): RallarUnsubscribe;
}
