import type { QueueBoxPubSubBridge } from './queue-box-pub-sub-contracts.ts';

/**
 * The given bridge, whose subscriptions drop each notice that arrives once `receiving` aborts; a notice already handed
 * to its subscriber runs on.
 */
export function toReceivingQueueBoxPubSubBridge(
    bridge: QueueBoxPubSubBridge,
    receiving: AbortSignal
): QueueBoxPubSubBridge {
    return {
        publish: (channel, message) => bridge.publish(channel, message),
        subscribe: (channel, onMessage, onSubscribed) =>
            bridge.subscribe(channel, (message) => receiving.aborted ? undefined : onMessage(message), onSubscribed)
    };
}
