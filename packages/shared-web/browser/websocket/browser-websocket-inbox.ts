import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

const RALLAR_WS_ANY_MESSAGE_CALLBACK_ID = 'rallar:ws:any-message';

export type BrowserWebSocketInboxSubscriber = Readonly<{
    id: string;
    order: number;
    onMessage(message: ALMessage): void | Promise<void>;
}>;

export type BrowserWebSocketInbox = Readonly<{
    subscribe(subscriber: BrowserWebSocketInboxSubscriber): RallarUnsubscribe;
    attach(ctx?: ApiMiddleware): void;
    detach(ctx?: ApiMiddleware): void;
    isAttached(): boolean;
}>;

export type CreateBrowserWebSocketInboxOptions = Readonly<{
    readMiddleware: () => ApiMiddleware | undefined;
}>;

export function createBrowserWebSocketInbox(
    options: CreateBrowserWebSocketInboxOptions
): BrowserWebSocketInbox {
    const subscribers = new Map<string, BrowserWebSocketInboxSubscriber>();
    let attachedContext: ApiMiddleware | undefined;

    const dispatch = async (message: ALMessage): Promise<void> => {
        const ordered = [...subscribers.values()].sort((left, right) => left.order - right.order);
        for (const subscriber of ordered) {
            await subscriber.onMessage(message);
        }
    };

    const attach = (ctx = options.readMiddleware()): void => {
        if (!ctx || attachedContext || subscribers.size === 0) {
            return;
        }
        ctx.middleware.webSocketQueueBox.onAnyInboxMessageDo(
            RALLAR_WS_ANY_MESSAGE_CALLBACK_ID,
            { onMessage: dispatch }
        );
        attachedContext = ctx;
    };

    const detach = (ctx = attachedContext ?? options.readMiddleware()): void => {
        if (!attachedContext) {
            return;
        }
        ctx?.middleware.webSocketQueueBox.removeAnyInboxMessageCallback(
            RALLAR_WS_ANY_MESSAGE_CALLBACK_ID
        );
        attachedContext = undefined;
    };

    return {
        subscribe: (subscriber): RallarUnsubscribe => {
            if (subscribers.has(subscriber.id)) {
                throw new Error(`Duplicate Rallar WS inbox subscriber: ${subscriber.id}`);
            }
            subscribers.set(subscriber.id, subscriber);
            attach();
            return () => {
                subscribers.delete(subscriber.id);
                if (subscribers.size === 0) {
                    detach();
                }
            };
        },
        attach,
        detach,
        isAttached: (): boolean => attachedContext !== undefined
    };
}
