import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALMessageRejection } from '../../al-contracts/al-message-persistence-validation.ts';
import { isALDirectLiveValue } from '../../al-contracts/publication/is-al-direct-live-value.ts';
import type { ALInboundMessageRuntime } from '../../alm/inbound/al-inbound-message-runtime.ts';
import {
    recordALInboundAdmissionOutcome,
    type ALInboundRuntimeDiagnosticsSink
} from '../../alm/inbound/al-inbound-runtime-diagnostics.ts';
import { ALWaitingMessages } from '../../alm/inbound/live-value/al-waiting-messages.ts';
import { Either } from '../../resilience/Either.ts';
import { toError } from '../../resilience/to-error.ts';

export namespace WsQueueBoxClientHeldArrivals {
    export type Admission = Either<ALMessageRejection, ALInboundMessageRuntime.Acceptance>;

    export interface Dependencies {
        /** Whether a consumer registered now takes the message. */
        readonly hasConsumer: (message: ALMessage) => boolean;
        readonly admit: (message: ALMessage) => Promise<Admission>;
        /** The clock the admission judges message deadlines by. */
        readonly expiryClock: ALInboundMessageRuntime.Clock;
        readonly workerId: string;
        readonly diagnostics: ALInboundRuntimeDiagnosticsSink | undefined;
    }
}

/**
 * Keeps each arrival that no registered consumer takes yet, as every application message does while the page connects.
 * An admission confirms a message, so a held one is confirmed only once somebody here can have it. The arrivals a new
 * consumer takes are admitted one after another in the order they came, later ones but live values behind them, and the
 * admission judges each one's deadline then. Held in memory alone: a connect that ends takes them with it, and their
 * sender, told nothing, still owns them. Past the bound of what a session keeps in memory a new one is not taken, and
 * not confirmed either.
 */
export class WsQueueBoxClientHeldArrivals {
    private readonly dependencies: WsQueueBoxClientHeldArrivals.Dependencies;
    private readonly held: ALWaitingMessages;
    private releasing = false;

    constructor(dependencies: WsQueueBoxClientHeldArrivals.Dependencies) {
        this.dependencies = dependencies;
        this.held = new ALWaitingMessages(dependencies.expiryClock);
    }

    async accept(message: ALMessage): Promise<WsQueueBoxClientHeldArrivals.Admission> {
        if ((!this.releasing || isALDirectLiveValue(message)) && this.dependencies.hasConsumer(message)) {
            return await this.dependencies.admit(message);
        }
        return this.held.add(message) ? Either.ofRight({ kind: 'pending-admission' }) : this.refuse(message);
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

    private takeNext(): ALMessage | undefined {
        return this.held.takeNext(this.dependencies.hasConsumer);
    }

    private refuse(message: ALMessage): WsQueueBoxClientHeldArrivals.Admission {
        const refused: WsQueueBoxClientHeldArrivals.Admission = Either.ofRight({
            kind: 'not-admitted',
            reason: 'overloaded',
            dropReasonCode: 'overloaded'
        });
        recordALInboundAdmissionOutcome(this.dependencies.diagnostics, {
            workerId: this.dependencies.workerId,
            msg: message,
            carrier: 'ws',
            fromPeerId: message.id.senderId,
            admitted: refused
        });
        return refused;
    }
}
