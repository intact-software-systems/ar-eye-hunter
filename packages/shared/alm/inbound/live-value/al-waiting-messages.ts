import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { toALMessageEnvelopeBytes } from '../../../al-contracts/al-message-resource-limits.ts';
import { resolveALMessageEffectiveExpireAtMs } from '../../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '../../volatile-budget/al-volatile-session-budget.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';

interface WaitingMessage {
    readonly message: ALMessage;
    readonly bytes: number;
    readonly expiresAtMs: number;
}

/** Messages that wait in memory for a consumer, in the order of their first copies, within the bound of a session. */
export class ALWaitingMessages {
    private readonly expiryClock: ALInboundMessageRuntime.Clock;
    private readonly toKey: (message: ALMessage) => string;
    private readonly waiting = new Map<string, WaitingMessage>();
    private waitingBytes = 0;

    /** One message waits per key: by default each message, as its copies share the sender and the id. */
    constructor(expiryClock: ALInboundMessageRuntime.Clock, toKey: (message: ALMessage) => string = toMessageKey) {
        this.expiryClock = expiryClock;
        this.toKey = toKey;
    }

    /** False when there is no room for the message, also without those that expired. */
    add(message: ALMessage): boolean {
        const key = this.toKey(message);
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

    /** Removes the message that waits under the key of `message`. */
    remove(message: ALMessage): void {
        this.removeByKey(this.toKey(message));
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

function toMessageKey({ id }: ALMessage): string {
    return JSON.stringify([id.senderId, id.msgId]);
}
