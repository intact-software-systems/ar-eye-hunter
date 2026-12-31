import type {
    RallarMessage,
    RallarMessageHandle,
    RallarTypedMessageChannel
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { rallar } from '@shared-web/browser/rallar.ts';
import { resolveALFrozenMulticastAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import {
    EDGE_TRIAL_CONFIRMATION_TYPE_ID,
    EDGE_TRIAL_DATA_TYPE_ID,
    type EdgeTrialArrivalWay,
    type EdgeTrialCacheCounts
} from '../edge-trial-contract.ts';
import {
    EdgeReceiverStreams,
    type EdgeConfirmation,
    type EdgeFrameStamp,
    type EdgeReceiverPolicy
} from '../ledger/edge-receiver-streams.ts';
import type { EdgeRelayCachePolicy } from '../ledger/edge-relay-cache.ts';
import {
    EdgeSenderStream,
    type EdgeHandOver,
    type EdgeOpenMessage,
    type EdgeResend,
    type EdgeRoomStays,
    type EdgeSendEnd,
    type EdgeSenderPolicy,
    type EdgeSendRequest
} from '../ledger/edge-sender-stream.ts';
import { EdgeCacheExchange } from './edge-cache-exchange.ts';

const ENGINE_TASK_ID = 'edge-trial-ledger';

interface EdgeDataFrame<TPayload> {
    readonly stream: string;
    readonly position: number;
    readonly lowestOpenPosition: number;
    readonly isResend: boolean;
    readonly payload: TPayload;
}

interface EdgeConfirmationFrame {
    readonly confirmations: readonly EdgeConfirmation[];
}

/** `data` is a copy of a message, to a player or to the server. */
export type EdgeFrameKind = 'data' | 'confirmation';

export namespace EdgeReliableRoomChannel {
    export interface CacheInput {
        readonly policy: EdgeRelayCachePolicy;
        readonly readNeighbourIds: () => readonly string[];
        readonly counts: EdgeTrialCacheCounts;
        readonly forgetShare: number;
        readonly exchangeTtlMs: number;
    }

    export interface Policy {
        readonly sender: EdgeSenderPolicy;
        readonly receiver: EdgeReceiverPolicy;
        readonly confirmationTtlMs: number;
    }

    export interface Dependencies<TPayload> {
        readonly messages: typeof rallar.messages;
        readonly queueEngine: InboxOutboxEngine;
        /** The clock `queueEngine` schedules by. */
        readonly nowMs: () => number;
        readonly selfSessionId: string;
        readonly roomId: string;
        /** The sessions in the room as this page knows it now; empty while it knows none. */
        readonly readRoomStays: () => EdgeRoomStays;
        readonly deliver: (payload: TPayload, way: EdgeTrialArrivalWay) => void;
        readonly reportEnd: (end: EdgeSendEnd) => void;
        readonly reportResend: (message: EdgeOpenMessage<TPayload>, recipients: readonly string[]) => void;
        readonly reportHandOver: (message: EdgeHandOver<TPayload>) => void;
        readonly reportServerCopy: (position: number, msgId: string) => void;
        /** How long after its due time the shared engine ran the ledger's work. */
        readonly reportWorkDelay: (delayMs: number) => void;
        /** Each frame's handle, so the page can count what the carrier refused. */
        readonly observeFrame: (handle: RallarMessageHandle, kind: EdgeFrameKind) => void;
        readonly reportFailure: (error: Error) => void;
        /** Undefined for the two ends alone. */
        readonly cache: CacheInput | undefined;
    }
}

/**
 * Reliable room delivery owned by its two ends. Every frame between pages is an unreceipted RTC room send, so a relay only
 * forwards it. Where the policy allows it, the server gets a message for the recipients that RTC did not reach in time, and
 * its own receipt says who has it. The ledgers are one task on the page's shared engine, with no timer and no queue row of their own.
 */
export class EdgeReliableRoomChannel<TPayload extends object> {
    private readonly dependencies: EdgeReliableRoomChannel.Dependencies<TPayload>;
    private readonly policy: EdgeReliableRoomChannel.Policy;
    private readonly stream = crypto.randomUUID();
    private readonly sender: EdgeSenderStream<TPayload>;
    private readonly receiver: EdgeReceiverStreams;
    private readonly data: RallarTypedMessageChannel<EdgeDataFrame<TPayload>>;
    private readonly confirmations: RallarTypedMessageChannel<EdgeConfirmationFrame>;
    private readonly exchange: EdgeCacheExchange<TPayload> | undefined;

    constructor(dependencies: EdgeReliableRoomChannel.Dependencies<TPayload>, policy: EdgeReliableRoomChannel.Policy) {
        this.dependencies = dependencies;
        this.policy = policy;
        this.sender = new EdgeSenderStream(policy.sender);
        this.receiver = new EdgeReceiverStreams(policy.receiver);
        const channel = { purpose: 'notification', access: 'members', roomId: dependencies.roomId } as const;
        this.data = dependencies.messages.room<EdgeDataFrame<TPayload>>({
            ...channel,
            typeId: EDGE_TRIAL_DATA_TYPE_ID,
            topicId: 'room.edge.data'
        });
        this.confirmations = dependencies.messages.room<EdgeConfirmationFrame>({
            ...channel,
            typeId: EDGE_TRIAL_CONFIRMATION_TYPE_ID,
            topicId: 'room.edge.confirmation'
        });
        this.exchange = dependencies.cache && this.createExchange(dependencies.cache);
    }

    start(): void {
        this.dependencies.queueEngine.includeTask(ENGINE_TASK_ID, {
            name: ENGINE_TASK_ID,
            maxConcurrency: () => 1,
            isWork: () => (this.readEarliestDueAtMs() ?? Infinity) <= this.dependencies.nowMs(),
            runnable: async () => this.runDueWork(),
            ongoingTasks: []
        });
        this.data.onRtc((frame, message) => this.acceptData(frame, message));
        this.data.onWs(({ payload, ...position }, { senderId }) => {
            const stamp = { senderId, ...position };
            if (this.receiver.acceptServerCopy(stamp, this.dependencies.nowMs()) === 'first') {
                this.dependencies.deliver(payload, 'ws');
            }
            this.wakeAtEarliestDue();
        });
        this.exchange?.start();
        this.confirmations.onRtc((frame, message) => this.acceptConfirmations(frame, message.senderId));
    }

    /** Answers the message's position, or undefined when the ledger is full. */
    send(request: EdgeSendRequest<TPayload>): number | undefined {
        const message = this.sender.openMessage(request, this.dependencies.readRoomStays(), this.dependencies.nowMs());
        if (message !== undefined) {
            void this.followCopy(message, this.sendCopy(message, [...message.owed]));
            this.wakeAtEarliestDue();
        }
        return message?.position;
    }

    /** Asks a neighbour whose link just opened: the frames of the time before it are what a page tends to lack. */
    askNewNeighbour(neighbourId: string): void {
        if (this.dependencies.cache !== undefined) {
            this.dependencies.cache.counts.newNeighbourRequests += 1;
            this.exchange?.ask(neighbourId, 'everything');
        }
    }

    private createExchange(cache: EdgeReliableRoomChannel.CacheInput): EdgeCacheExchange<TPayload> {
        return new EdgeCacheExchange({
            ...this.dependencies,
            ...cache,
            observeFrame: (handle) => this.dependencies.observeFrame(handle, 'data'),
            readStatements: () => this.receiver.readStatements(),
            acceptFrame: (frame, fromPeerId) => {
                const outcome = this.acceptFrame(frame, fromPeerId, 'cache');
                this.exchange?.keep(frame);
                return outcome;
            }
        }, cache.policy);
    }

    private acceptData(frame: EdgeDataFrame<TPayload>, message: RallarMessage<EdgeDataFrame<TPayload>>): void {
        const { payload, ...position } = frame;
        const stamp = { senderId: message.senderId, ...position };
        const upstreamPeerId = this.exchange?.readUpstreamPeerId(message.raw);
        this.acceptFrame({ stamp, payload }, upstreamPeerId, stamp.isResend ? 'resend' : 'first-copy');
        this.exchange?.keep({
            stamp,
            payload,
            audience: resolveALFrozenMulticastAudience(message.raw.targets)?.recipientPeerIds ?? [],
            expiresAtMs: message.raw.constraints?.expiresAtMs ?? this.dependencies.nowMs()
        });
    }

    private acceptFrame(
        { stamp, payload }: { readonly stamp: EdgeFrameStamp; readonly payload: TPayload; },
        upstreamPeerId: string | undefined,
        way: EdgeTrialArrivalWay
    ): 'first' | 'duplicate' {
        const outcome = this.receiver.acceptFrame(stamp, upstreamPeerId, this.dependencies.nowMs());
        if (outcome === 'first') {
            this.dependencies.deliver(payload, way);
        }
        this.wakeAtEarliestDue();
        return outcome;
    }

    private acceptConfirmations(frame: EdgeConfirmationFrame, recipient: string): void {
        for (const confirmation of frame.confirmations) {
            if (confirmation.senderId === this.dependencies.selfSessionId && confirmation.stream === this.stream) {
                this.sender.acceptConfirmation(recipient, confirmation, this.dependencies.nowMs())
                    .forEach(this.dependencies.reportEnd);
            }
        }
        this.wakeAtEarliestDue();
    }

    private runDueWork(): void {
        const nowMs = this.dependencies.nowMs();
        this.dependencies.reportWorkDelay(nowMs - (this.readEarliestDueAtMs() ?? nowMs));
        const stays = this.dependencies.readRoomStays();
        const { resends, handOvers, ends } = this.sender.takeDueWork(stays, nowMs);
        ends.forEach(this.dependencies.reportEnd);
        for (const resend of resends) {
            const { message } = resend;
            // A page that left has no route, and its refusal would only ask for the next try.
            const present = resend.recipients.filter((recipient) => stays.size === 0 || stays.has(recipient));
            if (present.length > 0) {
                this.dependencies.reportResend(message, present);
                void this.followCopy(message, this.sendCopy(message, present), resend);
            }
        }
        for (const message of handOvers) {
            this.dependencies.reportHandOver(message);
            this.sendToServer(message);
        }
        if (this.exchange !== undefined) {
            this.receiver.takeDueGapNeighbours(nowMs).forEach((neighbourId) => this.askForGap(neighbourId));
        }
        const confirmations = [
            ...(this.policy.receiver.asking === undefined ? [] : this.receiver.takeDueAsks(nowMs)),
            ...this.receiver.takeDueConfirmations(nowMs)
        ];
        if (confirmations.length > 0) {
            void this.sendFrame(
                'confirmation',
                this.confirmations.sendRtc({ confirmations }, {
                    ack: 'none',
                    reliability: 'best-effort',
                    ttlMs: this.policy.confirmationTtlMs,
                    recipientPeerIds: [...new Set(confirmations.map(({ senderId }) => senderId))]
                })
            );
        }
        this.wakeAtEarliestDue();
    }

    private askForGap(neighbourId: string): void {
        if (this.dependencies.cache !== undefined) {
            this.dependencies.cache.counts.gapRequests += 1;
            this.exchange?.ask(neighbourId, 'gaps');
        }
    }

    private async sendCopy(
        message: EdgeOpenMessage<TPayload>,
        recipients: readonly string[]
    ): Promise<RallarMessageHandle | undefined> {
        return await this.sendFrame(
            'data',
            this.data.sendRtc(this.toDataFrame(message), {
                ack: 'none',
                reliability: 'best-effort',
                ttlMs: this.readRemainingMs(message),
                recipientPeerIds: recipients
            })
        );
    }

    /**
     * With the channel's default `receiver` receipt. The server takes a list as it takes a room broadcast's: its receipt
     * waits for nobody who is out of the room and then reads `acknowledged`, so only the recipients it names count.
     */
    private sendToServer(message: EdgeOpenMessage<TPayload>): void {
        void this.sendFrame(
            'data',
            this.data.sendWs(this.toDataFrame(message), {
                ttlMs: this.readRemainingMs(message),
                recipientPeerIds: [...message.owed]
            })
        ).then((handle) => {
            if (handle !== undefined) {
                this.dependencies.reportServerCopy(message.position, handle.msgId);
                handle.onEvent(({ evidence }) => {
                    this.sender.acceptServerReceipt(message.position, evidence.confirmedRecipientPeerIds)
                        .forEach(this.dependencies.reportEnd);
                });
            }
        });
    }

    private toDataFrame(message: EdgeOpenMessage<TPayload>): EdgeDataFrame<TPayload> {
        return {
            stream: this.stream,
            position: message.position,
            lowestOpenPosition: this.sender.readLowestOpenPosition(),
            isResend: message.copies > 1,
            payload: message.payload
        };
    }

    private readRemainingMs(message: EdgeOpenMessage<TPayload>): number {
        return Math.max(1, message.expiresAtMs - this.dependencies.nowMs());
    }

    /** Tells the ledger when RTC refuses the copy. */
    private async followCopy(
        message: EdgeOpenMessage<TPayload>,
        sent: Promise<RallarMessageHandle | undefined>,
        resend?: EdgeResend<TPayload>
    ): Promise<void> {
        const handle = await sent;
        await handle?.wait({ timeoutMs: this.readRemainingMs(message) });
        const state = handle?.lifecycle().state ?? 'failed';
        if (state === 'rejected' || state === 'failed') {
            if (resend?.isAnswer) {
                this.sender.acceptAnswerRefusal(resend, this.dependencies.nowMs());
            }
            else {
                this.sender.acceptRefusal(message.position, message.copies, this.dependencies.nowMs());
            }
            this.wakeAtEarliestDue();
        }
    }

    /** Answers undefined, and reports it, when the send itself threw. */
    private async sendFrame(
        kind: EdgeFrameKind,
        sent: Promise<RallarMessageHandle>
    ): Promise<RallarMessageHandle | undefined> {
        try {
            const handle = await sent;
            this.dependencies.observeFrame(handle, kind);
            return handle;
        }
        catch (error) {
            this.dependencies.reportFailure(toError(error));
            return undefined;
        }
    }

    private readEarliestDueAtMs(): number | undefined {
        const dueAtMs = [this.sender.readEarliestDueAtMs(), this.receiver.readEarliestDueAtMs()].filter((atMs) =>
            atMs !== undefined
        );
        return dueAtMs.length === 0 ? undefined : Math.min(...dueAtMs);
    }

    private wakeAtEarliestDue(): void {
        this.dependencies.queueEngine.wakeAt(ENGINE_TASK_ID, this.readEarliestDueAtMs());
    }
}
