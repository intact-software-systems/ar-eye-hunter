import { BrowserRallarMessageSender } from '@shared-web/browser/messages/browser-rallar-message-sender.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type {
    RallarMessage,
    RallarRtcStatus,
    RallarSubscriptionScope,
    RallarUnsubscribe
} from '@shared-web/browser/rallar.ts';
import { AL_DELIVERY_ADMITTED_STATES, isALDeliveryAdmitted } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import {
    createRallarGameAuthorityEnvelope,
    createRallarGameAuthoritySequenceTracker,
    decodeRallarGameAuthorityEnvelope,
    deriveRallarGameAuthorityDiagnostics,
    resolveRallarGameAuthorityTypeIds,
    type RallarGameAuthorityClientStatus,
    type RallarGameAuthorityCommandResult,
    type RallarGameAuthorityDiagnostics,
    type RallarGameAuthorityEnvelope,
    type RallarGameAuthorityEnvelopeKind,
    type RallarGameAuthoritySendResult,
    type RallarGameAuthorityStatusListener,
    type RallarGameAuthorityTypeIds
} from '@shared/rallar-game/mod.ts';
import { isRallarGamePlayer, readRallarGameTargetParticipation } from '../match/rallar-game-participation.ts';
import { isRallarGameRoomTarget } from '../transport/is-rallar-game-room-target.ts';
import type {
    RallarGameAuthorityClientConfig,
    RallarGameAuthorityClientHandle,
    RallarGameAuthorityCommandOptions
} from './rallar-game-authority-client-contracts.ts';
import {
    decodeAuthorityCommandResult,
    notReadyAuthoritySendResult
} from './rallar-game-authority-message-results.ts';

export namespace RallarGameAuthorityClient {
    export interface RoomTarget {
        readonly roomId?: string;
        readonly roomRef?: GroupRef;
    }
    export interface WsEnvelopeOptions {
        readonly reliability: 'best-effort' | 'at-least-once';
        readonly ack: 'none' | 'receiver';
        readonly key?: string;
        readonly trackPending?: boolean;
    }
    export interface WsEnvelopeInput<T> {
        readonly kind: RallarGameAuthorityEnvelope<T>['kind'];
        readonly payload: T;
        readonly typeId: string;
        readonly options: RallarGameAuthorityClient.WsEnvelopeOptions;
    }
    export interface EnvelopeSender {
        readonly roomId: string;
        readonly senderId: string;
    }
    export interface EnvelopeAcceptanceOptions {
        readonly senderId?: string;
    }
}

export class RallarGameAuthorityClient<TCommand, TSnapshot, TEvent, TPresence = never>
    implements RallarGameAuthorityClientHandle<TCommand, TSnapshot, TEvent, TPresence> {
    private readonly config: RallarGameAuthorityClientConfig<TCommand, TSnapshot, TEvent, TPresence>;
    private readonly typeIds: RallarGameAuthorityTypeIds;
    private readonly sequenceTracker = createRallarGameAuthoritySequenceTracker();
    private readonly statusNotifications = new SynchronousNotifications<RallarGameAuthorityClientStatus>((error) => {
        console.error('Error notifying Rallar Game authority status handler', error);
    });
    private readonly pendingCommands = new Map<number, number>();
    private subscriptions: RallarSubscriptionScope | undefined;
    private started = false;
    private stopped = false;
    private nextSeq = 1;
    private lastRtcStatus: RallarRtcStatus | undefined;
    private lastPresenceAtEpochMs: number | undefined;
    private lastSnapshotRepairAtEpochMs: number | undefined;
    private lastAuthoritySeenAtEpochMs: number | undefined;
    private lastCommandResultAtEpochMs: number | undefined;
    private lastSnapshotAtEpochMs: number | undefined;
    private lastEventAtEpochMs: number | undefined;
    private currentStatus: RallarGameAuthorityClientStatus;

    public constructor(
        config: RallarGameAuthorityClientConfig<TCommand, TSnapshot, TEvent, TPresence>
    ) {
        this.config = config;
        this.typeIds = resolveRallarGameAuthorityTypeIds(
            config.topicId,
            config.typeIds
        );
        this.currentStatus = this.createStatus('idle');
    }

    public async start(): Promise<RallarGameAuthorityClientStatus> {
        if (this.started && !this.stopped) {
            return this.currentStatus;
        }
        this.started = true;
        this.stopped = false;
        this.sequenceTracker.reset();
        this.subscriptions = this.config.rallar.subscriptions();
        this.subscribeToState();
        this.subscribeToAuthorityMessages();
        this.subscribeToPeerAssistMessages();
        this.refreshStatus();
        return this.currentStatus;
    }

    public stop(): void {
        if (this.stopped) {
            return;
        }
        this.stopped = true;
        this.started = false;
        this.pendingCommands.clear();
        const subscriptions = this.subscriptions;
        this.subscriptions = undefined;
        try {
            subscriptions?.unsubscribe();
        }
        finally {
            this.publishStatus('stopped');
        }
    }

    public status(): RallarGameAuthorityClientStatus {
        return this.currentStatus;
    }

    public diagnostics(): RallarGameAuthorityDiagnostics {
        return deriveRallarGameAuthorityDiagnostics({ status: this.currentStatus });
    }

    public async sendCommand(
        command: TCommand,
        options: RallarGameAuthorityCommandOptions = {}
    ): Promise<RallarGameAuthoritySendResult<RallarMessageHandle>> {
        return await this.sendWsEnvelope({
            kind: 'command',
            payload: command,
            typeId: this.typeIds.command,
            options: {
                reliability: 'at-least-once',
                ack: 'receiver',
                key: options.key,
                trackPending: true
            }
        });
    }

    public async requestSync<TPayload>(
        payload?: TPayload
    ): Promise<RallarGameAuthoritySendResult<RallarMessageHandle>> {
        return await this.sendWsEnvelope({
            kind: 'sync-request',
            payload: payload ?? {},
            typeId: this.typeIds.syncRequest,
            options: { reliability: 'at-least-once', ack: 'receiver' }
        });
    }

    public async publishPresence(
        presence: TPresence
    ): Promise<RallarGameAuthoritySendResult<RallarMessageHandle>> {
        if (!this.config.peerAssist?.enabled) {
            return {
                status: 'skipped',
                transport: 'rtc',
                reason: 'Peer assist is disabled.'
            };
        }
        return await this.sendRtcEnvelope('presence', presence, this.typeIds.presence);
    }

    public async publishSnapshotRepair(
        snapshot: TSnapshot
    ): Promise<RallarGameAuthoritySendResult<RallarMessageHandle>> {
        if (!this.config.peerAssist?.snapshotRepair) {
            return {
                status: 'skipped',
                transport: 'rtc',
                reason: 'Peer snapshot repair is disabled.'
            };
        }
        return await this.sendRtcEnvelope('snapshot', snapshot, this.typeIds.snapshot);
    }

    public onStatus(listener: RallarGameAuthorityStatusListener): RallarUnsubscribe {
        return this.statusNotifications.subscribeAndNotify(listener, this.currentStatus).unsubscribe;
    }

    private subscribeToState(): void {
        this.subscriptions
            ?.add(this.config.rallar.rooms.onChange(() => this.refreshStatus()))
            .add(this.config.rallar.rtc.onStatus((status) => {
                this.lastRtcStatus = status;
                this.refreshStatus();
            }));
    }

    private subscribeToAuthorityMessages(): void {
        this.subscriptions
            ?.add(
                this.config.rallar.messages.ws.onMessage<RallarGameAuthorityEnvelope<RallarGameAuthorityCommandResult>>(
                    { topicId: this.config.topicId, typeId: this.typeIds.commandResult },
                    async (message) => await this.acceptCommandResultMessage(message)
                )
            )
            .add(this.config.rallar.messages.ws.onMessage<RallarGameAuthorityEnvelope<TSnapshot>>(
                { topicId: this.config.topicId, typeId: this.typeIds.snapshot },
                async (message) => await this.acceptWsSnapshotMessage(message)
            ))
            .add(this.config.rallar.messages.ws.onMessage<RallarGameAuthorityEnvelope<TEvent>>(
                { topicId: this.config.topicId, typeId: this.typeIds.event },
                async (message) => await this.acceptEventMessage(message)
            ));
    }

    private subscribeToPeerAssistMessages(): void {
        this.subscriptions
            ?.add(this.config.rallar.messages.rtc.onMessage<RallarGameAuthorityEnvelope<TSnapshot>>(
                { topicId: this.config.topicId, typeId: this.typeIds.snapshot },
                async (message) => await this.acceptRtcSnapshotMessage(message)
            ))
            .add(this.config.rallar.messages.rtc.onMessage<RallarGameAuthorityEnvelope<TPresence>>(
                { topicId: this.config.topicId, typeId: this.typeIds.presence },
                async (message) => await this.acceptPresenceMessage(message)
            ));
    }

    private async sendWsEnvelope<T>(
        input: RallarGameAuthorityClient.WsEnvelopeInput<T>
    ): Promise<RallarGameAuthoritySendResult<RallarMessageHandle>> {
        if (this.stopped) {
            return { status: 'stopped', transport: 'ws' };
        }
        const room = this.readRoomTarget();
        const senderId = this.readLocalPeerId();
        const participation = readRallarGameTargetParticipation(this.config.rallar, senderId, room);
        if (participation.status !== 'present') {
            return { status: 'not-ready', reason: 'Current room participation is not confirmed.' };
        }
        if (!isRallarGamePlayer(participation)) {
            return { status: 'skipped', reason: 'Spectators cannot change the game.' };
        }
        if (!room.roomId || !senderId) {
            this.refreshStatus();
            return notReadyAuthoritySendResult('ws');
        }
        const envelope = this.createEnvelope(input.kind, input.payload, {
            roomId: room.roomId,
            senderId
        });
        if (input.options.trackPending) {
            this.pendingCommands.set(envelope.seq, envelope.sentAtEpochMs);
        }
        const result = await this.config.rallar.messages
            .room<RallarGameAuthorityEnvelope<T>>({
                topicId: this.config.topicId,
                typeId: input.typeId,
                roomId: room.roomRef ? undefined : room.roomId,
                roomRef: room.roomRef,
                purpose: 'notification',
                access: 'members'
            })
            .sendWs(envelope, {
                resourceId: input.options.key,
                reliability: input.options.reliability,
                ack: input.options.ack
            });
        const outcome = await result.wait({
            until: AL_DELIVERY_ADMITTED_STATES,
            timeoutMs: BrowserRallarMessageSender.DEFAULT_MESSAGE_TTL_MS
        });
        const sent = isALDeliveryAdmitted(outcome.lifecycle);
        if (!sent && input.options.trackPending) {
            this.pendingCommands.delete(envelope.seq);
        }
        this.refreshStatus();
        return sent
            ? { status: 'sent', transport: 'ws', seq: envelope.seq, raw: result }
            : {
                status: 'failed',
                transport: 'ws',
                seq: envelope.seq,
                raw: result,
                reason: outcome.lifecycle.evidence.reason
            };
    }

    private async sendRtcEnvelope<T>(
        kind: RallarGameAuthorityEnvelope<T>['kind'],
        payload: T,
        typeId: string
    ): Promise<RallarGameAuthoritySendResult<RallarMessageHandle>> {
        if (this.stopped) {
            return { status: 'stopped', transport: 'rtc' };
        }
        const room = this.readRoomTarget();
        const senderId = this.readLocalPeerId();
        const participation = readRallarGameTargetParticipation(this.config.rallar, senderId, room);
        if (participation.status !== 'present') {
            return { status: 'not-ready', reason: 'Current room participation is not confirmed.' };
        }
        if (!isRallarGamePlayer(participation)) {
            return { status: 'skipped', reason: 'Spectators cannot change the game.' };
        }
        if (!room.roomId || !senderId) {
            this.refreshStatus();
            return notReadyAuthoritySendResult('rtc');
        }
        const envelope = this.createEnvelope(kind, payload, {
            roomId: room.roomId,
            senderId
        });
        const result = await this.config.rallar.messages
            .room<RallarGameAuthorityEnvelope<T>>({
                topicId: this.config.topicId,
                typeId,
                roomId: room.roomRef ? undefined : room.roomId,
                roomRef: room.roomRef,
                purpose: 'notification',
                access: 'members'
            })
            .sendRtc(envelope, {
                reliability: 'best-effort',
                ack: 'none',
                ttlMs: 5_000
            });
        const outcome = await result.wait({ until: AL_DELIVERY_ADMITTED_STATES, timeoutMs: 5_000 });
        const sent = isALDeliveryAdmitted(outcome.lifecycle);
        this.recordPeerAssistSend(kind, sent, envelope.sentAtEpochMs);
        this.refreshStatus();
        return sent
            ? { status: 'sent', transport: 'rtc', seq: envelope.seq, raw: result }
            : {
                status: 'failed',
                transport: 'rtc',
                seq: envelope.seq,
                raw: result,
                reason: outcome.lifecycle.evidence.reason
            };
    }

    private recordPeerAssistSend(
        kind: RallarGameAuthorityEnvelopeKind,
        sent: boolean,
        sentAtEpochMs: number
    ): void {
        if (kind === 'presence' && sent) {
            this.lastPresenceAtEpochMs = sentAtEpochMs;
        }
        if (kind === 'snapshot' && sent) {
            this.lastSnapshotRepairAtEpochMs = sentAtEpochMs;
        }
    }

    private async acceptCommandResultMessage(
        message: RallarMessage<RallarGameAuthorityEnvelope<RallarGameAuthorityCommandResult>>
    ): Promise<void> {
        if (!isRallarGameRoomTarget(message.raw, this.readRoomTarget().roomRef)) {
            return;
        }

        if (
            !this.acceptEnvelope(message.payload, 'command-result', {
                senderId: this.config.authority.id
            })
        ) {
            return;
        }
        const commandResult = decodeAuthorityCommandResult(message.payload.payload);
        if (commandResult) {
            this.pendingCommands.delete(commandResult.commandSeq);
        }
        this.lastAuthoritySeenAtEpochMs = message.payload.sentAtEpochMs;
        this.lastCommandResultAtEpochMs = message.payload.sentAtEpochMs;
        this.refreshStatus();
        await this.config.onCommandResult?.(message.payload);
    }

    private async acceptWsSnapshotMessage(
        message: RallarMessage<RallarGameAuthorityEnvelope<TSnapshot>>
    ): Promise<void> {
        if (!isRallarGameRoomTarget(message.raw, this.readRoomTarget().roomRef)) {
            return;
        }

        if (
            !this.acceptEnvelope(message.payload, 'snapshot', {
                senderId: this.config.authority.id
            })
        ) {
            return;
        }
        this.lastAuthoritySeenAtEpochMs = message.payload.sentAtEpochMs;
        this.lastSnapshotAtEpochMs = message.payload.sentAtEpochMs;
        this.refreshStatus();
        await this.config.onSnapshot?.(message.payload);
    }

    private async acceptEventMessage(
        message: RallarMessage<RallarGameAuthorityEnvelope<TEvent>>
    ): Promise<void> {
        if (!isRallarGameRoomTarget(message.raw, this.readRoomTarget().roomRef)) {
            return;
        }

        if (
            !this.acceptEnvelope(message.payload, 'event', {
                senderId: this.config.authority.id
            })
        ) {
            return;
        }
        this.lastAuthoritySeenAtEpochMs = message.payload.sentAtEpochMs;
        this.lastEventAtEpochMs = message.payload.sentAtEpochMs;
        this.refreshStatus();
        await this.config.onEvent?.(message.payload);
    }

    private async acceptRtcSnapshotMessage(
        message: RallarMessage<RallarGameAuthorityEnvelope<TSnapshot>>
    ): Promise<void> {
        if (!isRallarGameRoomTarget(message.raw, this.readRoomTarget().roomRef)) {
            return;
        }

        if (!this.isPlayerSession(message.senderId)) {
            return;
        }
        const acceptRepair = this.config.peerAssist?.acceptSnapshotRepair;
        if (!this.config.peerAssist?.snapshotRepair || !acceptRepair) {
            return;
        }
        if (!this.acceptEnvelope(message.payload, 'snapshot')) {
            return;
        }
        if (
            !await acceptRepair(message.payload, message) || this.stopped ||
            !isRallarGameRoomTarget(message.raw, this.readRoomTarget().roomRef) ||
            !this.isPlayerSession(message.senderId)
        ) {
            return;
        }
        this.lastSnapshotRepairAtEpochMs = Date.now();
        this.lastSnapshotAtEpochMs = message.payload.sentAtEpochMs;
        this.refreshStatus();
        await this.config.onSnapshot?.(message.payload);
    }

    private async acceptPresenceMessage(
        message: RallarMessage<RallarGameAuthorityEnvelope<TPresence>>
    ): Promise<void> {
        if (!isRallarGameRoomTarget(message.raw, this.readRoomTarget().roomRef)) {
            return;
        }

        if (!this.config.peerAssist?.enabled || !this.isPlayerSession(message.senderId)) {
            return;
        }
        if (
            !this.acceptEnvelope(message.payload, 'presence', {
                senderId: message.senderId
            })
        ) {
            return;
        }
        this.lastPresenceAtEpochMs = message.payload.sentAtEpochMs;
        this.refreshStatus();
        await this.config.onPresence?.(message.payload);
    }

    private isPlayerSession(sessionId: string): boolean {
        return isRallarGamePlayer(
            readRallarGameTargetParticipation(this.config.rallar, sessionId, this.readRoomTarget())
        );
    }

    private acceptEnvelope<T>(
        envelope: RallarGameAuthorityEnvelope<T>,
        kind: RallarGameAuthorityEnvelopeKind,
        options: RallarGameAuthorityClient.EnvelopeAcceptanceOptions = {}
    ): boolean {
        if (this.stopped) {
            return false;
        }
        return decodeRallarGameAuthorityEnvelope(envelope, this.config.protocol).fold(
            () => false,
            (decoded) =>
                this.sequenceTracker.accept(decoded, {
                    protocol: this.config.protocol,
                    roomId: this.readRoomTarget().roomId,
                    senderId: options.senderId,
                    authorityKind: this.config.authority.kind,
                    authorityId: this.config.authority.id,
                    minAuthorityEpoch: this.config.authority.epoch,
                    kinds: [kind]
                }).accepted
        );
    }

    private createEnvelope<T>(
        kind: RallarGameAuthorityEnvelope<T>['kind'],
        payload: T,
        options: RallarGameAuthorityClient.EnvelopeSender
    ): RallarGameAuthorityEnvelope<T> {
        return createRallarGameAuthorityEnvelope({
            protocol: this.config.protocol,
            kind,
            roomId: options.roomId,
            senderId: options.senderId,
            seq: this.nextSeq++,
            authority: this.config.authority,
            payload
        });
    }

    private refreshStatus(): void {
        if (this.stopped) {
            return;
        }
        const room = this.readRoomTarget();
        const localPeerId = this.readLocalPeerId();
        this.publishStatus(
            !this.started
                ? 'idle'
                : room.roomId && localPeerId
                ? 'ready'
                : 'degraded'
        );
    }

    private publishStatus(
        phase: RallarGameAuthorityClientStatus['phase'],
        reason?: string
    ): void {
        this.currentStatus = this.createStatus(phase, reason);
        this.statusNotifications.publishLatest(this.currentStatus);
    }

    private createStatus(
        phase: RallarGameAuthorityClientStatus['phase'],
        reason?: string
    ): RallarGameAuthorityClientStatus {
        const room = this.readRoomTarget();
        const readyPeerIds = uniqueSorted(this.lastRtcStatus?.readyPeerIds ?? []);
        const snapshotRepairEnabled = this.config.peerAssist?.snapshotRepair === true;
        const peerAssistEnabled = this.config.peerAssist?.enabled === true ||
            snapshotRepairEnabled;
        return {
            phase,
            protocol: this.config.protocol,
            topicId: this.config.topicId,
            roomId: room.roomId,
            roomRef: room.roomRef,
            localPeerId: this.readLocalPeerId(),
            authority: this.config.authority,
            started: this.started,
            stopped: this.stopped,
            pendingCommandCount: this.pendingCommands.size,
            peerAssist: {
                enabled: peerAssistEnabled,
                snapshotRepairEnabled,
                readyPeerIds,
                lastPresenceAtEpochMs: this.lastPresenceAtEpochMs,
                lastSnapshotRepairAtEpochMs: this.lastSnapshotRepairAtEpochMs
            },
            authorityTtlMs: this.config.authorityTtlMs,
            lastAuthoritySeenAtEpochMs: this.lastAuthoritySeenAtEpochMs,
            lastCommandResultAtEpochMs: this.lastCommandResultAtEpochMs,
            lastSnapshotAtEpochMs: this.lastSnapshotAtEpochMs,
            lastEventAtEpochMs: this.lastEventAtEpochMs,
            updatedAtEpochMs: Date.now(),
            reason
        };
    }

    private readRoomTarget(): RallarGameAuthorityClient.RoomTarget {
        const roomState = this.config.rallar.rooms.state();
        const roomRef = this.config.roomRef ?? roomState.currentRoomRef;
        const roomId = this.config.roomId ?? roomRef?.groupId ??
            roomState.currentRoomId;
        return { roomId, roomRef };
    }

    private readLocalPeerId(): string | undefined {
        return this.config.rallar.session()?.sessionId;
    }
}

function uniqueSorted(values: readonly string[]): readonly string[] {
    return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}
