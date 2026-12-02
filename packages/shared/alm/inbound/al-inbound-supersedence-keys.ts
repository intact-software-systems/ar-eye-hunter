/**
 * A latest-wins row belongs to one sender's stream: the key the application named, under the sender that wrote it, so
 * another sender naming the same key starts a stream of its own.
 */
export function toALInboundSupersedenceLatestKey(namespace: string, senderId: string, supersedenceKey: string): string {
    return `${namespace}:supersedence:latest:${senderId}:${supersedenceKey}`;
}

/** A replacement row marks one sender's message replaced; a `replacesMsgId` reaches only its own sender's messages. */
export function toALInboundSupersedenceReplacementKey(namespace: string, senderId: string, msgId: string): string {
    return `${namespace}:supersedence:replacement:${senderId}:${msgId}`;
}
