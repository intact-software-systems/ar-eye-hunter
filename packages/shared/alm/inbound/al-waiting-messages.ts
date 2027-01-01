import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { toALMessageEnvelopeBytes } from '../../al-contracts/al-message-resource-limits.ts';
import { resolveALMessageEffectiveExpireAtMs } from '../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '../volatile-budget/al-volatile-session-budget.ts';
import type { ALInboundMessageRuntime } from './al-inbound-message-runtime.ts';

type WaitingMessageId = Pick<ALMessage['id'], 'msgId' | 'senderId'>;

interface WaitingMessage {
    readonly message: ALMessage;
    readonly bytes: number;
    readonly expiresAtMs: number;
}

/** Messages that wait in memory for a consumer, in the order of their first copies, within the bound of a session. */
export class ALWaitingMessages {
    private readonly expiryClock: ALInboundMessageRuntime.Clock;
    /** By sender and message id. */
    private readonly waiting = new Map<string, WaitingMessage>();
    private waitingBytes = 0;

    constructor(expiryClock: ALInboundMessageRuntime.Clock) {
        this.expiryClock = expiryClock;
    }

    /** False when there is no room for the message, also without those that expired. */
    add(message: ALMessage): boolean {
        const key = toWaitingKey(message.id);
        if (this.waiting.has(key)) {
            return true;
        }
        const bytes = toALMessageEnvelopeBytes(message);
        if (!this.hasRoomFor(bytes)) {
            this.removeExpired();
        }
        if (!this.hasRoomFor(bytes)) {
            return false;
        }
        const expiresAtMs = resolveALMessageEffectiveExpireAtMs(message) ?? Infinity;
        this.waiting.set(key, { message, bytes, expiresAtMs });
        this.waitingBytes += bytes;
        return true;
    }

    /** Removes and answers the first message that `isTaken` names. */
    takeNext(isTaken: (message: ALMessage) => boolean): ALMessage | undefined {
        for (const [key, { message }] of this.waiting) {
            if (isTaken(message)) {
                this.removeByKey(key);
                return message;
            }
        }
        return undefined;
    }

    removeExpired(): void {
        const nowMs = this.expiryClock.nowMs();
        for (const [key, { expiresAtMs }] of this.waiting) {
            if (expiresAtMs <= nowMs) {
                this.removeByKey(key);
            }
        }
    }

    remove(id: WaitingMessageId): void {
        this.removeByKey(toWaitingKey(id));
    }

    private removeByKey(key: string): void {
        this.waitingBytes -= this.waiting.get(key)?.bytes ?? 0;
        this.waiting.delete(key);
    }

    private hasRoomFor(bytes: number): boolean {
        return this.waiting.size < AL_VOLATILE_SESSION_LIMITS.maxAdmissions &&
            this.waitingBytes + bytes <= AL_VOLATILE_SESSION_LIMITS.maxBytes;
    }
}

function toWaitingKey({ senderId, msgId }: WaitingMessageId): string {
    return JSON.stringify([senderId, msgId]);
}
