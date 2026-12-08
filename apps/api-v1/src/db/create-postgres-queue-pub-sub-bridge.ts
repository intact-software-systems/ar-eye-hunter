import { decodeJsonWireValue, type JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import {
    decodeQueueBoxPubSubMessage,
    QUEUE_BOX_PUB_SUB_NOTICE_MAX_BYTES,
    type QueueBoxPubSubBridge
} from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import type { ApiV1DatabaseNotificationPort } from './api-v1-database-lifecycle.ts';

export function createPostgresQueuePubSubBridge(
    notification: ApiV1DatabaseNotificationPort
): QueueBoxPubSubBridge {
    return {
        publish: async (channel, message) => {
            const notice = decodeQueueBoxPubSubMessage(message, channel);
            if (!notice) {
                throw new TypeError('PostgreSQL QueueBox notification is invalid or exceeds its wire budget');
            }
            await notification.notify(channel, notice);
        },
        subscribe: async (channel, onMessage, onSubscribed) => {
            // postgres.js calls a LISTEN's readiness again each time it reopens the listener's lost session.
            let subscriptions = 0;
            await notification.listen(
                channel,
                async (payload) => {
                    const message = parsePostgresPubSubMessage(payload);
                    if (message === undefined) {
                        return;
                    }
                    await onMessage(message);
                },
                () => {
                    subscriptions += 1;
                    if (subscriptions > 1) {
                        console.warn('PostgreSQL QueueBox notification listener subscribed again', {
                            channel,
                            subscriptions
                        });
                    }
                    onSubscribed?.();
                }
            );
        }
    };
}

function parsePostgresPubSubMessage(payload: string): JsonWireValue | undefined {
    if (computeUtf8ByteLength(payload) >= QUEUE_BOX_PUB_SUB_NOTICE_MAX_BYTES) {
        return undefined;
    }
    try {
        return decodeJsonWireValue(JSON.parse(payload), 'PostgreSQL QueueBox pub/sub message');
    }
    catch {
        return undefined;
    }
}
