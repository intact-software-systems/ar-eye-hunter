import type {
    RallarDirectorOutputOptions,
    RallarDirectorRelayClaim,
    RallarDirectorRelayHandle,
    RallarDirectorRelayMessage,
    RallarDirectorRelaySendResult,
    RallarMessageOrderGap
} from '@shared-web/browser/rallar.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { RallarGameEnvelope, RallarGameEnvelopeKind } from '../envelopes.ts';
import type {
    RallarGameEnvelopeHandler,
    RallarGameMatchConfig,
    RallarGameTypeIds
} from '../match/rallar-game-match-contracts.ts';
import { readRallarGameSessionRole } from '../match/rallar-game-participation.ts';
import type { RallarGameSendResult } from '../transport/rallar-game-send-result.ts';
import type { RallarGameFreshDirectorStatus } from './rallar-game-fresh-director-status.ts';

export namespace RallarGameDirectorRelayRuntime {
    export interface EnvelopeInput<T> {
        readonly message: RallarDirectorRelayMessage<RallarGameEnvelope<T>>;
        readonly kind: RallarGameEnvelopeKind;
        readonly handler: RallarGameEnvelopeHandler<T> | undefined;
        readonly requireFreshDirectorSender?: boolean;
    }

    export interface EnvelopeOptions {
        readonly directorEpoch: number;
        readonly roomId?: string;
        readonly senderId?: string;
        readonly sentAtEpochMs?: number;
    }

    export interface Input<TInput, TIntent, TSnapshot, TEvent, TPresence> {
        readonly config: RallarGameMatchConfig<TInput, TIntent, TSnapshot, TEvent, TPresence>;
        readonly typeIds: RallarGameTypeIds;
        readonly heartbeatTtlMs: number;
        isStopped(): boolean;
        readFreshDirectorStatus(): RallarGameFreshDirectorStatus | undefined;
        createEnvelope<T>(
            kind: RallarGameEnvelopeKind,
            payload: T,
            options: EnvelopeOptions
        ): RallarGameEnvelope<T>;
        routeEnvelope<T>(
            envelope: RallarGameEnvelope<T>,
            kind: RallarGameEnvelopeKind,
            handler: RallarGameEnvelopeHandler<T> | undefined
        ): Promise<void>;
        routeRelayEnvelope<T>(input: EnvelopeInput<T>): Promise<void>;
        syncRequested(atEpochMs: number): void;
    }
}

/** Owns the match director-relay lifecycle and reliable director transport. */
export class RallarGameDirectorRelayRuntime<TInput, TIntent, TSnapshot, TEvent, TPresence> {
    private readonly input: RallarGameDirectorRelayRuntime.Input<TInput, TIntent, TSnapshot, TEvent, TPresence>;
    private relay:
        | RallarDirectorRelayHandle<
            RallarGameEnvelope<TIntent>,
            RallarGameEnvelope<TEvent>,
            RallarGameEnvelope<TSnapshot>
        >
        | undefined;
    /** The latest sync request made while no fresh director was known; the next fresh director receives it. */
    private heldSyncPayload: object | undefined;

    constructor(
        input: RallarGameDirectorRelayRuntime.Input<TInput, TIntent, TSnapshot, TEvent, TPresence>
    ) {
        this.input = input;
    }

    start(): void {
        this.relay = this.createRelay();
    }

    stop(): void {
        this.relay?.stop();
        this.relay = undefined;
        this.heldSyncPayload = undefined;
    }

    /** The director's own intent is routed here and claims nothing: only the WS server arbitrates a claim. */
    async sendIntent(intent: TIntent, claim?: RallarDirectorRelayClaim): Promise<RallarGameSendResult> {
        if (this.input.isStopped()) {
            return stoppedResult();
        }

        const director = this.input.readFreshDirectorStatus();
        if (!director) {
            return noDirectorResult();
        }

        const envelope = this.input.createEnvelope('intent', intent, {
            directorEpoch: director.appointment.epoch
        });
        if (director.isDirector) {
            await this.input.routeEnvelope(envelope, 'intent', this.input.config.onIntent);
            return { status: 'sent', transport: 'local' };
        }

        return toRelaySendResult(await this.ensureRelay().sendIntent(envelope, claim));
    }

    async publishEvent(event: TEvent, options?: RallarDirectorOutputOptions): Promise<RallarGameSendResult> {
        if (this.input.isStopped()) {
            return stoppedResult();
        }

        const director = this.input.readFreshDirectorStatus();
        if (!director) {
            return noDirectorResult();
        }
        if (!director.isDirector) {
            return {
                status: 'not-director',
                reason: 'Only the fresh local director can publish events.'
            };
        }

        const envelope = this.input.createEnvelope('event', event, {
            directorEpoch: director.appointment.epoch
        });
        return toRelaySendResult(await this.ensureRelay().sendOutput(envelope, options));
    }

    async sendSnapshot(envelope: RallarGameEnvelope<TSnapshot>): Promise<RallarGameSendResult> {
        return toRelaySendResult(await this.ensureRelay().sendSnapshot(envelope));
    }

    async requestSync(payload?: object): Promise<RallarGameSendResult> {
        if (this.input.isStopped()) {
            return stoppedResult();
        }

        const syncPayload = payload ?? {};
        const director = this.input.readFreshDirectorStatus();
        if (!director) {
            this.heldSyncPayload = syncPayload;
            return heldSyncResult();
        }

        this.heldSyncPayload = undefined;
        const envelope = this.input.createEnvelope('sync-request', syncPayload, {
            directorEpoch: director.appointment.epoch
        });
        this.input.syncRequested(envelope.sentAtEpochMs);
        if (!director.isDirector) {
            return toRelaySendResult(await this.ensureRelay().requestSync(envelope));
        }

        await this.input.routeEnvelope(envelope, 'sync-request', this.input.config.onSyncRequest);
        if (this.input.config.readSnapshot) {
            const relay = await this.ensureRelay().requestSync(envelope);
            if (relay.status !== 'sent') {
                return toRelaySendResult(relay);
            }
        }
        return { status: 'sent', transport: 'local' };
    }

    /**
     * Called on every director status change, so a sync request made before a fresh director was known reaches the
     * director once one is, without waiting for a peer. It is started, not awaited, like a gap's sync request.
     */
    startHeldSync(): void {
        const payload = this.heldSyncPayload;
        if (payload === undefined) {
            return;
        }
        this.heldSyncPayload = undefined;
        const { config } = this.input;
        void this.requestSync(payload).catch((error) => {
            console.error(
                `Failed to send the held sync request for Rallar Game match ${
                    config.matchId ?? '(no match id)'
                } (${config.protocol}):`,
                error
            );
        });
    }

    private async readSnapshot(): Promise<RallarGameEnvelope<TSnapshot> | undefined> {
        const { config } = this.input;
        const sessionId = config.rallar.session()?.sessionId;
        const state = config.rallar.rooms.state();
        const roomRef = config.roomRef ?? state.currentRoomRef;
        const role = readRallarGameSessionRole(state, sessionId, config);
        if (this.input.isStopped() || !roomRef || role === undefined || role === 'spectator') {
            return undefined;
        }
        const snapshot = await config.readSnapshot?.();
        const currentState = config.rallar.rooms.state();
        const currentRoomRef = config.roomRef ?? currentState.currentRoomRef;
        const currentRole = readRallarGameSessionRole(currentState, sessionId, config);
        if (
            snapshot === undefined || this.input.isStopped() || config.rallar.session()?.sessionId !== sessionId ||
            !currentRoomRef || !isSameGroupRef(roomRef, currentRoomRef) || currentRole === undefined ||
            currentRole === 'spectator'
        ) {
            return undefined;
        }
        const director = this.input.readFreshDirectorStatus();
        return !director?.isDirector ? undefined : this.input.createEnvelope('snapshot', snapshot, {
            directorEpoch: director.appointment.epoch
        });
    }

    private createRelay(): RallarDirectorRelayHandle<
        RallarGameEnvelope<TIntent>,
        RallarGameEnvelope<TEvent>,
        RallarGameEnvelope<TSnapshot>
    > {
        const { config, typeIds } = this.input;
        return config.rallar.director.createRelay<
            RallarGameEnvelope<TIntent>,
            RallarGameEnvelope<TEvent>,
            RallarGameEnvelope<TSnapshot>
        >({
            roomId: config.roomRef ? undefined : config.roomId,
            roomRef: config.roomRef,
            topicId: config.topicId,
            intentTypeId: typeIds.intent,
            outputTypeId: typeIds.event,
            heartbeatTypeId: typeIds.heartbeat,
            snapshotTypeId: typeIds.snapshot,
            syncRequestTypeId: typeIds.syncRequest,
            heartbeatIntervalMs: Math.max(500, this.input.heartbeatTtlMs / 2),
            snapshotIntervalMs: config.autoSnapshotIntervalMs,
            readSnapshot: config.readSnapshot ? () => this.readSnapshot() : undefined,
            onIntent: async (message) =>
                await this.input.routeRelayEnvelope({
                    message,
                    kind: 'intent',
                    handler: config.onIntent
                }),
            onOutput: async (message) =>
                await this.input.routeRelayEnvelope({
                    message,
                    kind: 'event',
                    handler: config.onEvent,
                    requireFreshDirectorSender: true
                }),
            onOutputGap: (gap) => this.startSyncOnGap(gap),
            onSnapshot: async (message) =>
                await this.input.routeRelayEnvelope({
                    message,
                    kind: 'snapshot',
                    handler: config.onSnapshot,
                    requireFreshDirectorSender: true
                }),
            onSyncRequest: async (message) =>
                await this.input.routeRelayEnvelope({
                    message: message as RallarDirectorRelayMessage<RallarGameEnvelope<object>>,
                    kind: 'sync-request',
                    handler: config.onSyncRequest
                })
        });
    }

    /**
     * The stream's next event waits for the gap callback, so the sync request is started, not awaited. A gap the
     * sender said is over, most often a lost unreceipted event, asks for nothing: the next snapshot repairs it, as it
     * repairs a sync request that fails as a result value.
     */
    private startSyncOnGap(gap: RallarMessageOrderGap): void {
        if (gap.reason === 'ended-at-sender') {
            return;
        }
        const { config } = this.input;
        void this.requestSync({ reason: 'event-order-gap' }).catch((error) => {
            console.error(
                `Failed to request a sync for Rallar Game match ${
                    config.matchId ?? '(no match id)'
                } (${config.protocol}) in room ${gap.roomRef.groupId} after event order gap ${gap.reason}:`,
                error
            );
        });
    }

    private ensureRelay(): RallarDirectorRelayHandle<
        RallarGameEnvelope<TIntent>,
        RallarGameEnvelope<TEvent>,
        RallarGameEnvelope<TSnapshot>
    > {
        if (this.input.isStopped()) {
            throw new Error('Cannot create Rallar Game relay after match stop.');
        }
        this.relay ??= this.createRelay();
        return this.relay;
    }
}

function toRelaySendResult(relay: RallarDirectorRelaySendResult): RallarGameSendResult {
    if (relay.status === 'sent') {
        return { status: 'sent', transport: 'director-relay', relay };
    }

    const status = relay.status === 'stale-director' ? 'no-director' : relay.status;
    return {
        status,
        transport: 'director-relay',
        relay,
        reason: relay.reason
    };
}

function stoppedResult(): RallarGameSendResult {
    return { status: 'stopped', reason: 'Rallar Game match is stopped.' };
}

function heldSyncResult(): RallarGameSendResult {
    return {
        status: 'no-director',
        reason: 'No fresh director is available; the sync request is sent when one is.'
    };
}

function noDirectorResult(): RallarGameSendResult {
    return { status: 'no-director', reason: 'No fresh director is available.' };
}
