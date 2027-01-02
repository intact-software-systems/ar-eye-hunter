import type {
    RallarTopicSubscription,
    RallarTopicSubscriptionStatus
} from '@shared-web/browser/messages/rallar-message-contracts.ts';

export namespace BrowserTopicSubscriptionToken {
    export interface Input {
        readonly release: (token: BrowserTopicSubscriptionToken) => Promise<void>;
        /** Called once, when the token is refused or lapses, whatever ended it. */
        readonly onEnded: () => void;
    }
}

/** One `subscribe` call's handle; its owner settles it and answers its release. */
export class BrowserTopicSubscriptionToken implements RallarTopicSubscription {
    #status: RallarTopicSubscriptionStatus = 'pending';
    readonly #settled = Promise.withResolvers<RallarTopicSubscriptionStatus>();
    readonly #input: BrowserTopicSubscriptionToken.Input;

    public constructor(input: BrowserTopicSubscriptionToken.Input) {
        this.#input = input;
    }

    public status(): RallarTopicSubscriptionStatus {
        return this.#status;
    }

    public async wait(): Promise<RallarTopicSubscriptionStatus> {
        return await this.#settled.promise;
    }

    public async unsubscribe(): Promise<void> {
        await this.#input.release(this);
    }

    /** A refused or lapsed token keeps its status. */
    public settle(status: RallarTopicSubscriptionStatus): void {
        if (isEnded(this.#status)) {
            return;
        }
        this.#status = status;
        if (status !== 'pending') {
            this.#settled.resolve(status);
        }
        if (isEnded(status)) {
            this.#input.onEnded();
        }
    }
}

function isEnded(status: RallarTopicSubscriptionStatus): boolean {
    return status === 'refused' || status === 'lapsed';
}
