import type {
    RallarRoomSession,
    RallarTopicSubscription,
    RallarTypedMessageChannel,
    RallarTypedPayloadListener
} from '@shared-web/browser/rallar.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

import { resolveShowRights } from './show-topic.ts';

/** This page's ear on the show: it subscribes as soon as the host has given the right to, and again after each return. */
export class ShowSubscription {
    private readonly channel: Pick<RallarTypedMessageChannel<ApiJsonObject>, 'subscribe'>;
    private readonly receive: RallarTypedPayloadListener<ApiJsonObject>;
    private subscription: RallarTopicSubscription | undefined;

    constructor(
        channel: Pick<RallarTypedMessageChannel<ApiJsonObject>, 'subscribe'>,
        receive: RallarTypedPayloadListener<ApiJsonObject>
    ) {
        this.channel = channel;
        this.receive = receive;
    }

    /** With every change of the room while this page is in it. */
    follow(session: Pick<RallarRoomSession, 'topicRole'>): void {
        const status = this.subscription?.status();
        if (resolveShowRights(session).subscribe && status !== 'active' && status !== 'pending') {
            this.subscription = this.channel.subscribe(this.receive);
        }
    }

    stop(): void {
        void this.subscription?.unsubscribe();
    }
}
