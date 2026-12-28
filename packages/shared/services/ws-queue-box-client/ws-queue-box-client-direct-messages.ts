import type { ALMessage } from '../../al-contracts/al-contract.ts';
import {
    AL_MESSAGE_RESOURCE_LIMITS,
    computeALMessageEnvelopeBytes
} from '../../al-contracts/al-message-resource-limits.ts';
import type { ALMessageHandlingPlan } from '../../al-contracts/al-policy.ts';
import { isALFastMessage } from '../../al-contracts/publication/is-al-fast-message.ts';
import type { ALInboundPlanner } from '../../alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime } from '../../alm/inbound/al-inbound-message-runtime.ts';
import {
    recordALInboundAdmissionOutcome,
    type ALInboundRuntimeDiagnosticsSink
} from '../../alm/inbound/al-inbound-runtime-diagnostics.ts';
import type { ALSessionAppHandOvers } from '../../alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '../../alm/volatile-budget/al-volatile-session-budget.ts';
import { Either } from '../../resilience/Either.ts';
import { toError } from '../../resilience/to-error.ts';
import type { OnDirectWebSocketClientMessageCallback } from '../queue-message-callbacks.ts';
import { recordWsQueueBoxClientConsumerInvocation } from './record-ws-queue-box-client-consumer-invocation.ts';

export namespace WsQueueBoxClientDirectMessages {
    export interface Dependencies {
        /** The policy every arrival is planned by, which decides expiry, duplicates and unmet requirements. */
        readonly planIncomingMessage: ALInboundPlanner;
        /** The tab's one record of the messages it handed on; a direct message is in no store that could tell a copy. */
        readonly appHandOvers: ALSessionAppHandOvers;
        /** Gives the message to the consumers of every message, which see a direct one too. Nothing waits for them. */
        readonly notifyAnyConsumers: (message: ALMessage) => Promise<void>;
        /** The clock message deadlines are judged by. */
        readonly expiryClock: ALInboundMessageRuntime.Clock;
        readonly workClock: ALInboundMessageRuntime.Clock;
        readonly workerId: string;
        readonly diagnostics: ALInboundRuntimeDiagnosticsSink | undefined;
    }
}

/**
 * Hands each message of a direct topic to that topic's callback, and each fast message to the consumers of every message
 * alone, in the turn it arrived. Nothing is stored, queued or handed on again, so what is not handed on here is gone. No
 * message waits for another's callback. A message counts in flight until its topic's callback settles, and past the
 * bound of what a session keeps in memory a new one is dropped. The application's own listeners are not counted: one that
 * never settles would stop every later message (D1426).
 */
export class WsQueueBoxClientDirectMessages {
    private readonly dependencies: WsQueueBoxClientDirectMessages.Dependencies;
    private readonly callbacks = new Map<string, OnDirectWebSocketClientMessageCallback>();
    private messagesInFlight = 0;
    private bytesInFlight = 0;

    constructor(dependencies: WsQueueBoxClientDirectMessages.Dependencies) {
        this.dependencies = dependencies;
    }

    onDirectMessageDo(topicId: string, callback: OnDirectWebSocketClientMessageCallback): void {
        this.callbacks.set(topicId, callback);
    }

    /** `admitted` for a message it handed on; `undefined` for one neither fast nor of a direct topic, left alone. */
    acceptIfDirect(message: ALMessage): ALInboundMessageRuntime.Acceptance | undefined {
        const { topicId } = message.route;
        const callback = message.payload.typeId === topicId ? this.callbacks.get(topicId) : undefined;
        if (callback === undefined && !isALFastMessage(message)) {
            return undefined;
        }
        const acceptance = this.toAcceptance(message, callback);
        recordALInboundAdmissionOutcome(this.dependencies.diagnostics, {
            workerId: this.dependencies.workerId,
            msg: message,
            carrier: 'ws',
            fromPeerId: message.id.senderId,
            admitted: Either.ofRight(acceptance)
        });
        if (acceptance.kind === 'admitted') {
            this.dependencies.appHandOvers.noteHanded(message.id);
            if (callback !== undefined) {
                void this.callTopicConsumer(message, callback);
            }
            void this.dependencies.notifyAnyConsumers(message)
                .catch((caught) => logConsumerFailure(toError(caught)));
        }
        return acceptance;
    }

    private toAcceptance(
        message: ALMessage,
        callback: OnDirectWebSocketClientMessageCallback | undefined
    ): ALInboundMessageRuntime.Acceptance {
        const plan = this.dependencies.planIncomingMessage(message, { kind: 'trusted-server' }, {
            nowMs: this.dependencies.expiryClock.nowMs(),
            copy: 'arriving',
            dedupSeen: this.dependencies.appHandOvers.isHanded(message.id)
        });
        return toDropAcceptance(plan) ??
            (callback === undefined || this.hasRoomFor(toEnvelopeBytes(message))
                ? { kind: 'admitted' }
                : { kind: 'not-admitted', reason: 'overloaded', dropReasonCode: 'overloaded' });
    }

    private hasRoomFor(bytes: number): boolean {
        return this.messagesInFlight < AL_VOLATILE_SESSION_LIMITS.maxAdmissions &&
            this.bytesInFlight + bytes <= AL_VOLATILE_SESSION_LIMITS.maxBytes;
    }

    /** Calls the callback before it first waits, and settles, never rejecting, once the callback has. */
    private async callTopicConsumer(
        message: ALMessage,
        callback: OnDirectWebSocketClientMessageCallback
    ): Promise<void> {
        const { diagnostics, workClock } = this.dependencies;
        const bytes = toEnvelopeBytes(message);
        const beganAtMs = workClock.nowMs();
        let outcome: 'returned' | 'threw' = 'returned';
        this.messagesInFlight += 1;
        this.bytesInFlight += bytes;
        try {
            await callback.onMessage(message);
        }
        catch (caught) {
            outcome = 'threw';
            logConsumerFailure(toError(caught));
        }
        this.messagesInFlight -= 1;
        this.bytesInFlight -= bytes;
        recordWsQueueBoxClientConsumerInvocation(diagnostics, {
            message,
            selection: 'exact-type',
            outcome,
            beganAtMs,
            settledAtMs: workClock.nowMs()
        });
    }
}

/** Why the plan hands the message to nobody here; `undefined` when it is to be handed on. */
function toDropAcceptance(plan: ALMessageHandlingPlan): ALInboundMessageRuntime.Acceptance | undefined {
    if (plan.dropReasonCode === 'duplicate') {
        return { kind: 'duplicate', cause: 'handed-on' };
    }
    if (plan.dropReasonCode !== undefined) {
        const reason = plan.dropReasonCode === 'expired' ? 'expired' : plan.dropReason ?? plan.dropReasonCode;
        return { kind: 'not-admitted', reason, dropReasonCode: plan.dropReasonCode };
    }
    return plan.localDelivery.enabled ? undefined : { kind: 'not-admitted', reason: 'not-addressed' };
}

function toEnvelopeBytes(message: ALMessage): number {
    return computeALMessageEnvelopeBytes(message).right ?? AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes;
}

function logConsumerFailure(failure: Error): void {
    console.error('A direct message callback failed', failure);
}
