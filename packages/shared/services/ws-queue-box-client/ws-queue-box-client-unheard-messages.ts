import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALInboundMessageRuntime } from '../../alm/inbound/al-inbound-message-runtime.ts';
import { toError } from '../../resilience/to-error.ts';
import { WsQueueBoxClientWaitingMessages } from './ws-queue-box-client-waiting-messages.ts';

export namespace WsQueueBoxClientUnheardMessages {
    export interface Dependencies {
        readonly hasConsumer: () => boolean;
        /** Gives one message to every consumer registered now. */
        readonly handOver: (message: ALMessage) => Promise<void>;
        /** The clock message deadlines are judged by. */
        readonly expiryClock: ALInboundMessageRuntime.Clock;
    }
}

/**
 * Keeps the room events the state cache took, and so completed, while no application listener was registered. They are
 * handed over in their order, ahead of every later message, for as long as a listener is there. They are confirmed
 * already, so nothing is confirmed again; one that expired, or that came past the bound, is not handed over.
 */
export class WsQueueBoxClientUnheardMessages {
    private readonly dependencies: WsQueueBoxClientUnheardMessages.Dependencies;
    private readonly unheard: WsQueueBoxClientWaitingMessages;
    private handingOver = Promise.resolve();

    constructor(dependencies: WsQueueBoxClientUnheardMessages.Dependencies) {
        this.dependencies = dependencies;
        this.unheard = new WsQueueBoxClientWaitingMessages(dependencies.expiryClock);
    }

    keep(message: ALMessage): void {
        this.unheard.add(message);
    }

    /** Settles once every kept message was handed over or no consumer is left, and never rejects. */
    async release(): Promise<void> {
        this.handingOver = this.handingOver.then(async () => await this.handOverKept()).catch((caught) =>
            logHandOverFailure(toError(caught))
        );
        await this.handingOver;
    }

    private async handOverKept(): Promise<void> {
        for (let message = this.takeNext(); message !== undefined; message = this.takeNext()) {
            await this.dependencies.handOver(message).catch((caught) => logHandOverFailure(toError(caught)));
        }
    }

    private takeNext(): ALMessage | undefined {
        this.unheard.removeExpired();
        return this.unheard.takeNext(this.dependencies.hasConsumer);
    }
}

function logHandOverFailure(failure: Error): void {
    console.error('A message the page took while it connected could not be handed on', failure);
}
