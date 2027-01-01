import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { toALMessageEnvelopeBytes } from '../../al-contracts/al-message-resource-limits.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '../../alm/volatile-budget/al-volatile-session-budget.ts';
import type { ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import { toError } from '../../resilience/to-error.ts';

export namespace WsQueueBoxClientUnheardMessages {
    export interface Message {
        readonly message: ALMessage;
        readonly entry: ResourceEntry;
    }

    export interface Dependencies {
        /** Gives one message to every consumer registered now. */
        readonly handOver: (unheard: Message) => Promise<void>;
    }
}

/**
 * Keeps what a selective consumer took, and so completed, before any other consumer was registered: the state cache
 * takes a room's events while the page connects, and the application listens to the same events. The first registration
 * hands them over in their order, ahead of every later message. They are completed already, so nothing is confirmed
 * again, and past the bound of what a session keeps in memory a new one is not kept.
 */
export class WsQueueBoxClientUnheardMessages {
    private readonly dependencies: WsQueueBoxClientUnheardMessages.Dependencies;
    private kept: WsQueueBoxClientUnheardMessages.Message[] = [];
    private keptBytes = 0;
    private handingOver: Promise<void> | undefined;

    constructor(dependencies: WsQueueBoxClientUnheardMessages.Dependencies) {
        this.dependencies = dependencies;
    }

    keep(unheard: WsQueueBoxClientUnheardMessages.Message): void {
        const bytes = toALMessageEnvelopeBytes(unheard.message);
        if (
            this.kept.length < AL_VOLATILE_SESSION_LIMITS.maxAdmissions &&
            this.keptBytes + bytes <= AL_VOLATILE_SESSION_LIMITS.maxBytes
        ) {
            this.kept.push(unheard);
            this.keptBytes += bytes;
        }
    }

    /** Settles once every kept message was handed over, and never rejects. */
    async release(): Promise<void> {
        this.handingOver ??= this.handOverKept().finally(() => {
            this.handingOver = undefined;
        });
        await this.handingOver;
    }

    clear(): void {
        this.kept = [];
        this.keptBytes = 0;
    }

    private async handOverKept(): Promise<void> {
        const kept = this.kept;
        this.clear();
        for (const unheard of kept) {
            try {
                await this.dependencies.handOver(unheard);
            }
            catch (caught) {
                console.error('A message the page took while it connected could not be handed on', toError(caught));
            }
        }
    }
}
