import { toAuthSessionKey } from '@shared-web/browser/auth/to-auth-session-key.ts';
import type {
    RallarDirectorIntentLifetime,
    RallarDirectorOutputOptions,
    RallarDirectorRelayClaim,
    RallarDirectorRelayConfig,
    RallarDirectorRelayEnvelope,
    RallarDirectorRelayHandle,
    RallarDirectorRelayMessage,
    RallarDirectorRelaySendResult,
    RallarDirectorStatus
} from '@shared-web/browser/director/rallar-director-facade.ts';
import type {
    RallarMessagePayload,
    RallarTypedMessageChannel
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarMessagesOperations } from '@shared-web/browser/messages/rallar-message-operations.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { DEFAULT_RALLAR_GROUP_DIRECTOR_HEARTBEAT_TTL_MS } from '@shared/api/group-director.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import type { BrowserDirectorOutputChannels } from './browser-director-output-channels.ts';
import {
    isAcceptedDirectorRelayEnvelope,
    isDirectorRelayEnvelope,
    recordDirectorRelayHeartbeat
} from './browser-director-relay-observation.ts';
import type { BrowserDirectorRelayTransport } from './browser-director-relay-transport.ts';
import type { BrowserDirectorStatusRuntime } from './browser-director-status-runtime.ts';
import { BrowserDirectorSyncSnapshotWindow } from './browser-director-sync-snapshot-window.ts';

const RALLAR_DIRECTOR_DEFAULT_TOPIC_ID = 'app.rallar.director';
const DEFAULT_HEARTBEAT_INTERVAL_MS = 2_000;
const MIN_HEARTBEAT_INTERVAL_MS = 500;
const HEARTBEATS_PER_ALLOWANCE = 2;

export namespace BrowserDirectorRelaySession {
    export interface Input<TIntent, TOutput, TSnapshot> {
        readonly config: RallarDirectorRelayConfig<TIntent, TOutput, TSnapshot>;
        readonly status: BrowserDirectorStatusRuntime;
        readonly transport: BrowserDirectorRelayTransport;
        readonly messages: RallarMessagesOperations;
        /** The page's relay output channels, which hand each live relay its own output gaps. */
        readonly outputChannels: BrowserDirectorOutputChannels;
        readonly timers: Timers;
        readSession(): AuthSession | undefined;
        isConnected(): boolean;
        onStop(stop: () => void): void;
    }

    export interface InboundMessage<T> {
        readonly transport: 'rtc' | 'ws';
        readonly senderId: string;
        readonly envelope: RallarDirectorRelayEnvelope<T>;
        readonly roomRef: GroupRef | undefined;
    }
}

export class BrowserDirectorRelaySession<TIntent, TOutput, TSnapshot>
    implements RallarDirectorRelayHandle<TIntent, TOutput, TSnapshot> {
    private readonly input: BrowserDirectorRelaySession.Input<TIntent, TOutput, TSnapshot>;
    private readonly topicId: string;
    private readonly heartbeatTypeId: string;
    private readonly snapshotTypeId: string;
    private readonly syncRequestTypeId: string;
    private readonly roomTarget: string | GroupRef | undefined;
    private readonly outputChannel: RallarTypedMessageChannel<RallarDirectorRelayEnvelope<TOutput>>;
    /** Declares no order: a receiver tells a late snapshot by its content or, in a match, by its envelope's sequence. */
    private readonly snapshotChannel: RallarTypedMessageChannel<RallarDirectorRelayEnvelope<TSnapshot>>;
    private readonly subscriptions = new SubscriptionScope();
    private snapshotTimer: ReturnType<typeof setInterval> | undefined;
    private heartbeatIntervalMs: number | undefined;
    private cancelHeartbeat: (() => void) | undefined;
    private readonly syncSnapshotWindow: BrowserDirectorSyncSnapshotWindow;
    /** The session the relay was created for; another one that logs in on the page does not get it. */
    private readonly owner: string | undefined;
    private stopped = false;

    public constructor(
        input: BrowserDirectorRelaySession.Input<TIntent, TOutput, TSnapshot>
    ) {
        this.input = input;
        this.owner = this.readSessionKey();
        this.topicId = input.config.topicId ?? RALLAR_DIRECTOR_DEFAULT_TOPIC_ID;
        this.heartbeatTypeId = input.config.heartbeatTypeId ??
            `${this.topicId}.heartbeat`;
        this.snapshotTypeId = input.config.snapshotTypeId ??
            `${this.topicId}.snapshot`;
        this.syncRequestTypeId = input.config.syncRequestTypeId ??
            `${this.topicId}.sync-request`;
        this.roomTarget = input.config.roomRef ?? input.config.roomId;
        this.outputChannel = input.outputChannels.open<TOutput>({
            topicId: this.topicId,
            typeId: input.config.outputTypeId
        });
        this.snapshotChannel = input.messages.room<RallarDirectorRelayEnvelope<TSnapshot>>({
            topicId: this.topicId,
            typeId: this.snapshotTypeId,
            purpose: 'notification',
            access: 'members'
        });
        this.syncSnapshotWindow = new BrowserDirectorSyncSnapshotWindow({
            timers: input.timers,
            readsSnapshot: input.config.readSnapshot !== undefined,
            readStatus: this.status,
            canSendOnTimer: () => this.canSendOnTimer(),
            sendSnapshotOnTimer: () => this.sendOnTimer('snapshot', this.sendSnapshot)
        });
    }

    public start(): RallarDirectorRelayHandle<TIntent, TOutput, TSnapshot> {
        this.scheduleHeartbeat();
        this.subscribe();
        this.startSnapshotTimer();
        return this;
    }

    public readonly status = (): RallarDirectorStatus => this.input.status.read(this.roomTarget);

    public readonly sendIntent = async (
        intent: TIntent,
        lifetime?: RallarDirectorIntentLifetime | RallarDirectorRelayClaim
    ): Promise<RallarDirectorRelaySendResult> => {
        const guarded = this.guardSend();
        return guarded ?? await this.input.transport.sendCommand({
            current: this.status(),
            topicId: this.topicId,
            typeId: this.input.config.intentTypeId,
            payload: intent,
            lifetime
        });
    };

    public readonly sendOutput = async (
        output: TOutput,
        options?: RallarDirectorOutputOptions
    ): Promise<RallarDirectorRelaySendResult> => {
        const guarded = this.guardSend();
        return guarded ?? await this.input.transport.sendRoomEnvelope({
            channel: this.outputChannel,
            current: this.status(),
            topicId: this.topicId,
            typeId: this.input.config.outputTypeId,
            payload: output,
            ack: options?.ack
        });
    };

    public readonly sendHeartbeat = async (): Promise<RallarDirectorRelaySendResult> => {
        const guarded = this.guardSend();
        if (guarded) {
            return guarded;
        }
        const current = this.status();
        if (current.roomRef && current.appointment && current.isDirector) {
            this.input.status.recordHeartbeat(current.roomRef, current.appointment);
            this.input.status.emit();
        }
        return await this.input.transport.sendHeartbeat({
            current,
            topicId: this.topicId,
            typeId: this.heartbeatTypeId,
            payload: {
                sessionId: current.appointment?.sessionId,
                epoch: current.appointment?.epoch
            }
        });
    };

    public readonly sendSnapshot = async (
        snapshot?: TSnapshot
    ): Promise<RallarDirectorRelaySendResult> => {
        const guarded = this.guardSend();
        if (guarded) {
            return guarded;
        }
        const resolved = snapshot ?? await this.input.config.readSnapshot?.();
        if (resolved === undefined) {
            return { status: 'failed', reason: 'No director snapshot is available.' };
        }
        return await this.input.transport.sendRoomEnvelope({
            channel: this.snapshotChannel,
            current: this.status(),
            topicId: this.topicId,
            typeId: this.snapshotTypeId,
            payload: resolved,
            ack: undefined
        });
    };

    public readonly requestSync = async <TPayload>(
        payload?: TPayload
    ): Promise<RallarDirectorRelaySendResult> => {
        const guarded = this.guardSend();
        return guarded ?? this.syncSnapshotWindow.joinOwnRequest() ?? await this.input.transport.sendCommand({
            current: this.status(),
            topicId: this.topicId,
            typeId: this.syncRequestTypeId,
            payload: payload ?? {},
            lifetime: undefined
        });
    };

    public readonly stop = (): void => {
        if (this.stopped) {
            return;
        }
        this.stopped = true;
        try {
            this.subscriptions.unsubscribe();
        }
        finally {
            this.cancelHeartbeat?.();
            clearInterval(this.snapshotTimer);
            this.syncSnapshotWindow.cancel();
            this.input.onStop(this.stop);
        }
    };

    private guardSend(): RallarDirectorRelaySendResult | undefined {
        return this.hasEnded() ? authEndedResult() : undefined;
    }

    private subscribe(): void {
        this.subscriptions.add(this.input.outputChannels.onGap({
            topicId: this.topicId,
            typeId: this.input.config.outputTypeId,
            onOutputGap: this.input.config.onOutputGap,
            readStatus: this.status
        }));
        this.subscriptions.add(this.input.status.onStatus(() => {
            // The appointment goes last: it can find the auth session ended and stop the relay with its heartbeat.
            this.observeHeartbeatAllowance();
            this.syncSnapshotWindow.observeAppointment();
        }));
        this.subscriptions.add(this.input.messages.ws.onMessage<RallarDirectorRelayEnvelope>(
            { topicId: this.topicId },
            async (message) => {
                await this.receive({
                    transport: 'ws',
                    senderId: message.senderId,
                    roomRef: readALTargetGroupRef(message.raw),
                    envelope: message.payload
                });
            }
        ));
        this.subscribeToRtcRoomMessages();
    }

    private subscribeToRtcRoomMessages(): void {
        for (
            const typeId of [
                this.input.config.intentTypeId,
                this.syncRequestTypeId,
                this.input.config.outputTypeId,
                this.heartbeatTypeId,
                this.snapshotTypeId
            ]
        ) {
            this.subscriptions.add(
                this.input.messages.rtc.onMessage<RallarDirectorRelayEnvelope>(
                    { topicId: this.topicId, typeId },
                    async (message) => {
                        await this.receive({
                            transport: 'rtc',
                            senderId: message.senderId,
                            roomRef: readALTargetGroupRef(message.raw),
                            envelope: message.payload
                        });
                    }
                )
            );
        }
    }

    private async receive(
        input: BrowserDirectorRelaySession.InboundMessage<RallarMessagePayload>
    ): Promise<void> {
        const roomRef = this.status().roomRef;
        const commandTypeIds = [this.input.config.intentTypeId, this.syncRequestTypeId];
        if (
            this.hasEnded() || !roomRef || !input.roomRef ||
            !isSameGroupRef(roomRef, input.roomRef) ||
            !isDirectorRelayEnvelope(input.envelope, this.topicId) ||
            !isAcceptedDirectorRelayEnvelope(this.status(), input.envelope, commandTypeIds)
        ) {
            return;
        }
        await this.route({
            transport: input.transport,
            senderId: input.senderId,
            data: input.envelope.payload,
            envelope: input.envelope,
            receivedAtEpochMs: Date.now()
        });
    }

    private async route(
        message: RallarDirectorRelayMessage<RallarMessagePayload>
    ): Promise<void> {
        if (await this.routeObservedMessage(message)) {
            return;
        }
        if (!this.status().isDirector) {
            return;
        }
        await this.routeDirectorMessage(message);
    }

    private async routeObservedMessage(
        message: RallarDirectorRelayMessage<RallarMessagePayload>
    ): Promise<boolean> {
        if (message.envelope.typeId === this.heartbeatTypeId) {
            recordDirectorRelayHeartbeat(this.input.status, this.status(), message);
            return true;
        }
        if (message.envelope.typeId === this.input.config.outputTypeId) {
            await this.receiveOutput(message);
            return true;
        }
        if (message.envelope.typeId === this.snapshotTypeId) {
            await this.receiveSnapshot(message);
            return true;
        }
        return false;
    }

    private async routeDirectorMessage(
        message: RallarDirectorRelayMessage<RallarMessagePayload>
    ): Promise<void> {
        if (message.envelope.typeId === this.input.config.intentTypeId) {
            await this.receiveIntent(message);
            return;
        }
        if (message.envelope.typeId === this.syncRequestTypeId) {
            await this.receiveSyncRequest(message);
        }
    }

    private async receiveOutput(
        message: RallarDirectorRelayMessage<RallarMessagePayload>
    ): Promise<void> {
        const current = this.status();
        if (!current.isFresh || message.senderId !== current.appointment?.sessionId) {
            return;
        }
        await this.input.config.onOutput?.(
            toTypedRelayMessage<TOutput>(message)
        );
    }

    private async receiveSnapshot(
        message: RallarDirectorRelayMessage<RallarMessagePayload>
    ): Promise<void> {
        const current = this.status();
        if (!current.isFresh || message.senderId !== current.appointment?.sessionId) {
            return;
        }
        await this.input.config.onSnapshot?.(
            toTypedRelayMessage<TSnapshot>(message)
        );
    }

    private async receiveIntent(
        message: RallarDirectorRelayMessage<RallarMessagePayload>
    ): Promise<void> {
        const output = await this.input.config.onIntent?.(
            toTypedRelayMessage<TIntent>(message),
            this
        );
        const outputs = Array.isArray(output) ? output : output ? [output] : [];
        for (const item of outputs) {
            if (!this.input.isConnected()) {
                return;
            }
            await this.sendOutput(item as TOutput);
        }
    }

    private async receiveSyncRequest(
        message: RallarDirectorRelayMessage<RallarMessagePayload>
    ): Promise<void> {
        await this.input.config.onSyncRequest?.(
            message,
            this
        );
        this.syncSnapshotWindow.joinRoomRequest();
    }

    /** The next heartbeat is scheduled first, because a send can find the auth session ended and stop the relay. */
    private scheduleHeartbeat(): void {
        this.heartbeatIntervalMs = this.computeHeartbeatIntervalMs();
        this.cancelHeartbeat = this.input.timers.schedule(() => {
            this.scheduleHeartbeat();
            this.sendOnTimer('heartbeat', this.sendHeartbeat);
        }, this.heartbeatIntervalMs);
    }

    /** The appointment often arrives after the relay started, and a later one can allow another silence. */
    private observeHeartbeatAllowance(): void {
        if (this.heartbeatIntervalMs !== this.computeHeartbeatIntervalMs()) {
            this.cancelHeartbeat?.();
            this.scheduleHeartbeat();
        }
    }

    /** Receivers call the director stale after the appointment's allowance, whatever interval the caller asked for. */
    private computeHeartbeatIntervalMs(): number {
        const allowanceMs = this.status().appointment?.heartbeatTtlMs ?? DEFAULT_RALLAR_GROUP_DIRECTOR_HEARTBEAT_TTL_MS;
        return Math.min(
            this.input.config.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS,
            Math.max(MIN_HEARTBEAT_INTERVAL_MS, allowanceMs / HEARTBEATS_PER_ALLOWANCE)
        );
    }

    private startSnapshotTimer(): void {
        if (
            !this.input.config.readSnapshot ||
            this.input.config.snapshotIntervalMs === false
        ) {
            return;
        }
        this.snapshotTimer = setInterval(
            () => this.sendOnTimer('snapshot', this.sendSnapshot),
            this.input.config.snapshotIntervalMs ?? 2_000
        );
    }

    private sendOnTimer(kind: 'heartbeat' | 'snapshot', send: () => Promise<RallarDirectorRelaySendResult>): void {
        if (this.canSendOnTimer()) {
            void send().catch((error) => {
                console.error(`Failed to send director relay ${kind}:`, error);
            });
        }
    }

    /** A relay ends with its auth session, and stops where that is noticed. */
    private hasEnded(): boolean {
        const current = this.readSessionKey();
        if (!current || current !== (this.owner ?? current)) {
            this.stop();
        }
        return this.stopped;
    }

    private readSessionKey(): string | undefined {
        const session = this.input.readSession();
        return session && toAuthSessionKey(session);
    }

    private canSendOnTimer(): boolean {
        return !this.hasEnded() && this.input.isConnected() && this.status().isDirector;
    }
}

function authEndedResult(): RallarDirectorRelaySendResult {
    return { status: 'no-director', reason: 'Auth session ended.' };
}

/**
 * Applies the configured type-id contract after routing has matched that type id.
 * The payload object is intentionally not copied or transformed.
 */
function toTypedRelayMessage<TPayload>(
    message: RallarDirectorRelayMessage<RallarMessagePayload>
): RallarDirectorRelayMessage<TPayload>;
function toTypedRelayMessage(
    message: RallarDirectorRelayMessage<RallarMessagePayload>
): RallarDirectorRelayMessage<RallarMessagePayload> {
    return message;
}
