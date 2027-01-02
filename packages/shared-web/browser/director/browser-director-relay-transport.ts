import type {
    RallarDirectorIntentLifetime,
    RallarDirectorOutputOptions,
    RallarDirectorRelayClaim,
    RallarDirectorRelayEnvelope,
    RallarDirectorRelaySendResult,
    RallarDirectorRelaySendStatus,
    RallarDirectorStatus
} from '@shared-web/browser/director/rallar-director-facade.ts';
import { BrowserRallarMessageSender } from '@shared-web/browser/messages/browser-rallar-message-sender.ts';
import type {
    RallarMessageHandle,
    RallarTypedMessageChannel
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarMessagesOperations } from '@shared-web/browser/messages/rallar-message-operations.ts';
import type { ALQosPolicyRequest } from '@shared/al-contracts/al-policy.ts';
import { AL_CHANNEL_SEND_DEFAULTS } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';
import type { ALDeliveryFailure } from '@shared/alm/delivery/al-delivery-failure.ts';
import {
    AL_DELIVERY_ADMITTED_STATES,
    isALDeliveryAdmitted,
    type ALDeliveryLifecycle
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { isRallarValidationError } from '@shared/api/rallar-validation.ts';

export const RALLAR_DIRECTOR_RELAY_PROTOCOL = 'rallar.director.relay.v1';

const DIRECTOR_COMMAND_UNCONFIRMED_REASON = 'The director did not confirm the command before its deadline.';

/** How long a send that asks for no receipt lives: an unreceipted output, a snapshot or a heartbeat. */
const DIRECTOR_BEST_EFFORT_TTL_MS = 5_000;

const LIVE_VALUE_QOS: ALQosPolicyRequest = {
    durability: { algo: 'volatile' },
    supersedence: { algo: 'latest-wins' }
};

export namespace BrowserDirectorRelayTransport {
    export interface Input {
        readonly messages: RallarMessagesOperations;
        readSession(): AuthSession | undefined;
        /**
         * True while a held connection's WebSocket is not open: a WS send is then admitted to its queue and reaches no
         * member until the socket reopens. Without a connection the send's own connect opens one.
         */
        isWebSocketDown(): boolean;
    }

    /** What every director send stamps its envelope from: a command, an output, a heartbeat or a snapshot. */
    export interface EnvelopeInput<T> {
        readonly current: RallarDirectorStatus;
        readonly topicId: string;
        readonly typeId: string;
        readonly payload: T;
    }

    export interface SendCommandInput<T> extends EnvelopeInput<T> {
        /** An intent's own lifetime or its claim; undefined for every other intent and every sync request. */
        readonly lifetime: RallarDirectorIntentLifetime | RallarDirectorRelayClaim | undefined;
    }

    /** An output or a snapshot: one message to the room, over RTC or, when RTC has no ready lane, over WS. */
    export interface SendRoomEnvelopeInput<T> extends EnvelopeInput<T> {
        /** The relay's own channel for the type it sends. */
        readonly channel: RallarTypedMessageChannel<RallarDirectorRelayEnvelope<T>>;
        /** Undefined sends best effort; a stated ack asks the frozen room audience for a logical receipt. */
        readonly ack: RallarDirectorOutputOptions['ack'] | undefined;
    }
}

export class BrowserDirectorRelayTransport {
    private readonly input: BrowserDirectorRelayTransport.Input;

    public constructor(input: BrowserDirectorRelayTransport.Input) {
        this.input = input;
    }

    public async sendCommand<T>(
        input: BrowserDirectorRelayTransport.SendCommandInput<T>
    ): Promise<RallarDirectorRelaySendResult> {
        const rejection = this.readCommandRejection(input.current);
        if (rejection) {
            return rejection;
        }
        const roomRef = input.current.roomRef;
        if (!roomRef) {
            throw new Error('Validated director command target is missing.');
        }
        try {
            const receipt = await this.input.messages
                .room<RallarDirectorRelayEnvelope<T>>({
                    topicId: input.topicId,
                    typeId: input.typeId,
                    roomRef,
                    purpose: 'command',
                    access: 'members'
                })
                .send(createEnvelope(input), {
                    ack: 'group-leader',
                    strategy: 'rtc-with-ws-fallback',
                    ...toIntentDelivery(input.lifetime)
                });
            return await readDirectorReceipt(receipt, toDirectorReceiptWaitMs(input.lifetime));
        }
        catch (error) {
            if (!isRallarValidationError(error)) {
                throw error;
            }
            return { status: 'failed', reason: error.message };
        }
    }

    public async sendRoomEnvelope<T>(
        input: BrowserDirectorRelayTransport.SendRoomEnvelopeInput<T>
    ): Promise<RallarDirectorRelaySendResult> {
        const rejection = this.readRoomSendRejection(input.current);
        if (rejection) {
            return rejection;
        }
        const delivery = toRoomDelivery(input.ack);
        const receipt = await input.channel.send(createEnvelope(input), {
            roomRef: requireRoomRef(input.current),
            strategy: 'rtc-with-ws-fallback',
            ...delivery
        });
        return { ...await readRoomSendAdmission(receipt, delivery.ttlMs), receipt };
    }

    /**
     * A heartbeat is a live value: the newest one is all a member needs, so the server passes it on and stores nothing
     * (D1531). It goes over WS, and over RTC when WS does not admit it. While the socket is down it goes over RTC alone: a
     * frame queued for the socket would reach no member now.
     */
    public async sendHeartbeat<T>(
        input: BrowserDirectorRelayTransport.EnvelopeInput<T>
    ): Promise<RallarDirectorRelaySendResult> {
        const rejection = this.readRoomSendRejection(input.current);
        if (rejection) {
            return rejection;
        }
        const message = {
            roomRef: requireRoomRef(input.current),
            topicId: input.topicId,
            typeId: input.typeId,
            // Without it each heartbeat would be its own resource, which no later one replaces.
            resourceId: input.typeId,
            payload: createEnvelope(input),
            ...toRoomDelivery(undefined),
            qos: LIVE_VALUE_QOS
        };
        const { messages } = this.input;
        if (this.input.isWebSocketDown()) {
            const rtc = await messages.rtc.send(message);
            return { ...await readRoomSendAdmission(rtc, message.ttlMs), rtc };
        }
        const ws = await messages.ws.send(message);
        const admission = await readRoomSendAdmission(ws, message.ttlMs);
        // An explicit room refusal cannot be bypassed on the peer connection.
        if (admission.status === 'sent' || isRoomRefusal(ws.lifecycle())) {
            return { ...admission, ws };
        }
        const rtc = await messages.rtc.send(message);
        const fallback = await readRoomSendAdmission(rtc, message.ttlMs);
        return { ...fallback, ws, rtc };
    }

    private readCommandRejection(
        current: RallarDirectorStatus
    ): RallarDirectorRelaySendResult | undefined {
        if (!this.input.readSession()) {
            return { status: 'no-director', reason: 'Auth session ended.' };
        }
        if (!current.appointment || !current.roomRef || !current.roomId) {
            return {
                status: 'no-director',
                reason: 'No director is appointed for this room.'
            };
        }
        if (!current.isFresh) {
            return {
                status: 'stale-director',
                reason: 'The appointed director is stale or inactive.'
            };
        }
        return current.isDirector
            ? { status: 'not-director', reason: 'The local session is the director.' }
            : undefined;
    }

    private readRoomSendRejection(
        current: RallarDirectorStatus
    ): RallarDirectorRelaySendResult | undefined {
        if (!this.input.readSession()) {
            return { status: 'no-director', reason: 'Auth session ended.' };
        }
        if (!current.appointment || !current.roomRef || !current.roomId) {
            return {
                status: 'no-director',
                reason: 'No director is appointed for this room.'
            };
        }
        return current.isDirector
            ? undefined
            : {
                status: 'not-director',
                reason: 'Only the appointed local director can send director output.'
            };
    }
}

async function readRoomSendAdmission(
    send: RallarMessageHandle,
    timeoutMs: number
): Promise<Pick<RallarDirectorRelaySendResult, 'status' | 'reason'>> {
    const { lifecycle } = await send.wait({ until: AL_DELIVERY_ADMITTED_STATES, timeoutMs });
    return isALDeliveryAdmitted(lifecycle)
        ? { status: 'sent' }
        : { status: 'failed', reason: lifecycle.evidence.reason };
}

/** A claiming intent is exclusive on its resource (D176); one with a lifetime alone stays shared (D1391). */
function toIntentDelivery(lifetime: RallarDirectorIntentLifetime | RallarDirectorRelayClaim | undefined) {
    if (lifetime === undefined) {
        return {};
    }
    return lifetime.resourceId === undefined
        ? { ttlMs: lifetime.ttlMs }
        : { ownership: 'exclusive' as const, resourceId: lifetime.resourceId, ttlMs: lifetime.ttlMs };
}

/** An intent's confirmation is awaited no longer than the intent lives. */
function toDirectorReceiptWaitMs(
    lifetime: RallarDirectorIntentLifetime | RallarDirectorRelayClaim | undefined
): number {
    const commandTtlMs = AL_CHANNEL_SEND_DEFAULTS.command.ttlMs;
    return lifetime === undefined ? commandTtlMs : Math.min(lifetime.ttlMs, commandTtlMs);
}

/**
 * The room's leader confirms a command; a room without one refuses it `no-leader` on either carrier (D167), and the
 * server refuses an intent claiming a resource another session holds `held-by-other` (D176).
 */
async function readDirectorReceipt(
    receipt: RallarMessageHandle,
    timeoutMs: number
): Promise<RallarDirectorRelaySendResult> {
    const outcome = await receipt.wait({ until: ['acknowledged'], timeoutMs });
    const lifecycle = outcome.lifecycle;
    if (lifecycle.state === 'acknowledged') {
        return { status: 'sent', receipt };
    }
    return {
        status: toDirectorCommandFailureStatus(lifecycle.evidence.failure),
        receipt,
        reason: lifecycle.evidence.reason ?? DIRECTOR_COMMAND_UNCONFIRMED_REASON
    };
}

function toDirectorCommandFailureStatus(
    failure: ALDeliveryFailure | undefined
): Extract<RallarDirectorRelaySendStatus, 'no-director' | 'held-by-other' | 'failed'> {
    switch (failure?.kind) {
        case 'refused':
            return failure.reason === 'no-leader' ? 'no-director' : 'failed';
        case 'relay-rejected':
            if (failure.rejection.reason === 'no-leader') {
                return 'no-director';
            }
            return failure.rejection.reason === 'held-by-other' ? 'held-by-other' : 'failed';
        default:
            return 'failed';
    }
}

function createEnvelope<T>(input: BrowserDirectorRelayTransport.EnvelopeInput<T>): RallarDirectorRelayEnvelope<T> {
    if (!input.current.appointment || !input.current.roomId) {
        throw new Error('Cannot create director envelope without appointment.');
    }
    return {
        protocol: RALLAR_DIRECTOR_RELAY_PROTOCOL,
        topicId: input.topicId,
        typeId: input.typeId,
        roomId: input.current.roomId,
        epoch: input.current.appointment.epoch,
        sentAtEpochMs: Date.now(),
        payload: input.payload
    };
}

function requireRoomRef(current: RallarDirectorStatus): GroupRef {
    if (!current.roomRef) {
        throw new Error('Validated director room target is missing.');
    }
    return current.roomRef;
}

/** A receipted send is retried for the default message lifetime; an unreceipted one is sent once, best effort. */
function toRoomDelivery(ack: RallarDirectorOutputOptions['ack'] | undefined) {
    return ack === undefined
        ? { reliability: 'best-effort' as const, ack: 'none' as const, ttlMs: DIRECTOR_BEST_EFFORT_TTL_MS }
        : { reliability: 'at-least-once' as const, ack, ttlMs: BrowserRallarMessageSender.DEFAULT_MESSAGE_TTL_MS };
}

function isRoomRefusal(lifecycle: ALDeliveryLifecycle): boolean {
    const kind = lifecycle.evidence.failure?.kind;
    return kind === 'refused' || kind === 'relay-rejected';
}
