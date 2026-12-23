import { AppTopics, type AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { decodeViewResync } from '@shared/api/views/view-invalidation.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import type { RallarMessageListener } from '../messages/rallar-message-contracts.ts';
import type { RallarMessageSelectorInput } from '../messages/rallar-message-selectors.ts';
import type { RallarWsFacade } from '../rallar-realtime-facade.ts';
import type { BrowserRallarRooms } from '../rooms/browser-rallar-rooms.ts';

export namespace SubscribeViewRecovery {
    export interface Browser {
        readonly messages: {
            readonly ws: {
                onMessage(
                    selector: RallarMessageSelectorInput,
                    listener: RallarMessageListener<ApiJsonValue>
                ): () => void;
            };
        };
        readonly ws: Pick<RallarWsFacade, 'onLifecycle'>;
        session(): AuthSession | undefined;
    }
    export interface RoomBrowser extends Browser {
        readonly rooms: Pick<BrowserRallarRooms, 'onPresenceRestore'>;
    }

    export interface Input {
        /** Supply the socket when this subscriber owns connection recovery. */
        readonly browser: Pick<Browser, 'messages' | 'session'> & Partial<Pick<Browser, 'ws'>>;
        /**
         * Supply the rooms when the view follows a room: what the room was sent between the return of the socket and that
         * of the page reaches it only through this read.
         */
        readonly rooms?: Pick<BrowserRallarRooms, 'onPresenceRestore'>;
        readonly changed: () => void;
    }
}

/** Repairs canonical views after connection, room presence or cluster subscriber loss. */
export function subscribeViewRecovery(input: SubscribeViewRecovery.Input): () => void {
    const subscriptions = new SubscriptionScope();
    subscriptions.add(input.browser.messages.ws.onMessage({ topicId: AppTopics.viewResync }, (message) => {
        if (
            message.transport !== 'ws' || message.topicId !== AppTopics.viewResync ||
            message.typeId !== AppTopics.viewResync || input.browser.session() === undefined
        ) {
            return;
        }
        try {
            decodeViewResync(message.payload);
        }
        catch {
            return;
        }
        input.changed();
    }));
    if (input.browser.ws) {
        subscriptions.add(input.browser.ws.onLifecycle((event) => {
            if ((event.kind === 'open' || event.kind === 'connected') && input.browser.session() !== undefined) {
                input.changed();
            }
        }, { emitCurrent: false }));
    }
    if (input.rooms) {
        subscriptions.add(input.rooms.onPresenceRestore((event) => {
            if (event.status === 'restored') {
                input.changed();
            }
        }));
    }
    return () => subscriptions.unsubscribe();
}
