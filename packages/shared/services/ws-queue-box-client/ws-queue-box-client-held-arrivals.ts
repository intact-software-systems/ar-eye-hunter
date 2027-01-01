import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALMessageRejection } from '../../al-contracts/al-message-persistence-validation.ts';
import { toALMessageEnvelopeBytes } from '../../al-contracts/al-message-resource-limits.ts';
import type { ALInboundMessageRuntime } from '../../alm/inbound/al-inbound-message-runtime.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '../../alm/volatile-budget/al-volatile-session-budget.ts';
import { Either } from '../../resilience/Either.ts';
import { toError } from '../../resilience/to-error.ts';

export namespace WsQueueBoxClientHeldArrivals {
    export type Admission = Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>;

    export interface Dependencies {
        /** Whether a consumer registered now takes the message. */
        readonly hasConsumer: (message: ALMessage) => boolean;
        readonly admit: (message: ALMessage) => Promise<Admission>;
    }
}

/**
 * Keeps each arrival that no registered consumer takes yet, as every application message does while the page connects.
 * An admission confirms a message, so a held one is confirmed only once somebody here can have it. The arrivals a new
 * consumer takes are admitted one after another in the order they came, later ones behind them, and the admission judges
 * each one's deadline then. Held in memory alone: a connect that ends takes them with it, and their sender, told nothing,
 * still owns them. Past the bound of what a session keeps in memory a new one is not taken, and not confirmed either.
 */
export class WsQueueBoxClientHeldArrivals {
    private readonly dependencies: WsQueueBoxClientHeldArrivals.Dependencies;
    /** By sender and message id, in the order of their first copies. */
    private readonly held = new Map<string, ALMessage>();
    private heldBytes = 0;
    private releasing = false;

    constructor(dependencies: WsQueueBoxClientHeldArrivals.Dependencies) {
        this.dependencies = dependencies;
    }

    async accept(message: ALMessage): Promise<WsQueueBoxClientHeldArrivals.Admission> {
        if (!this.releasing && this.dependencies.hasConsumer(message)) {
            return await this.dependencies.admit(message);
        }
        const key = JSON.stringify([message.id.senderId, message.id.msgId]);
        if (!this.held.has(key)) {
            const bytes = toALMessageEnvelopeBytes(message);
            if (!this.hasRoomFor(bytes)) {
                return Either.ofRight({
                    kind: 'not-admitted',
                    reason: 'overloaded',
                    dropReasonCode: 'overloaded'
                });
            }
            this.held.set(key, message);
            this.heldBytes += bytes;
        }
        return Either.ofRight({ kind: 'pending-admission' });
    }

    /** Admits what the consumers registered now take. Never rejects: one that fails stays unconfirmed. */
    async release(): Promise<void> {
        if (this.releasing) {
            return;
        }
        this.releasing = true;
        for (let message = this.takeNext(); message !== undefined; message = this.takeNext()) {
            try {
                await this.dependencies.admit(message);
            }
            catch (caught) {
                console.error('A held arrival could not be admitted', toError(caught));
            }
        }
        this.releasing = false;
    }

    clear(): void {
        this.held.clear();
        this.heldBytes = 0;
    }

    private takeNext(): ALMessage | undefined {
        for (const [key, message] of this.held) {
            if (this.dependencies.hasConsumer(message)) {
                this.held.delete(key);
                this.heldBytes -= toALMessageEnvelopeBytes(message);
                return message;
            }
        }
        return undefined;
    }

    private hasRoomFor(bytes: number): boolean {
        return this.held.size < AL_VOLATILE_SESSION_LIMITS.maxAdmissions &&
            this.heldBytes + bytes <= AL_VOLATILE_SESSION_LIMITS.maxBytes;
    }
}
