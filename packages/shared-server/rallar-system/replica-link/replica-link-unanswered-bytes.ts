/**
 * How many bytes of messages a link sends ahead of its peer's answers. A peer that stopped reading makes this
 * process hold what it sends, and nothing on the transport says so before the heartbeat timeout; past the bound a
 * message is dropped. When all 200 members of a room dialed at once on three processes, up to 5 MiB were unanswered on a
 * healthy link; with 150 members a bound of 1 MiB dropped 20 to 39 % of their signals (D1279).
 */
export const REPLICA_LINK_MAX_UNANSWERED_BYTES = 8 * 1_024 * 1_024;

/**
 * A ping leaves after each so many bytes of messages, beside the heartbeat. A healthy peer has then answered for a
 * burst one round trip after it left, except for less than this many bytes at its end, which wait for the next ping
 * or heartbeat; what a link carries is bounded by its round trip and not by the heartbeat interval.
 */
export const REPLICA_LINK_PING_AFTER_BYTES = 64 * 1_024;

/**
 * Past how many unanswered bytes a link takes no more fast messages, whoever sent the bytes: the other half is left to
 * signals and notices, which set connections up and move sessions. A fast message may get lost, so it gives way (D1426).
 */
export const REPLICA_LINK_MAX_UNANSWERED_BYTES_FOR_FAST = REPLICA_LINK_MAX_UNANSWERED_BYTES / 2;

/**
 * How much of that one sender may hold, so that its burst leaves a quarter to everybody else. Past it that
 * sender's messages are dropped.
 */
export const REPLICA_LINK_MAX_UNANSWERED_BYTES_PER_SENDER = REPLICA_LINK_MAX_UNANSWERED_BYTES * 3 / 4;

interface UnansweredSend {
    readonly senderId: string;
    readonly bytes: number;
    /** All that was sent on the connection once this was. */
    readonly sentBytes: number;
}

/**
 * What one connection sent that its peer may not have read yet, in all and for each sender. The transport says nothing
 * of a peer that stopped reading, so this is the only measure of what this process holds for it.
 */
export class ReplicaLinkUnansweredBytes {
    private sentBytes = 0;
    private answeredBytes = 0;
    /** What the peer has not answered for, oldest first, and how many bytes of it are of each sender. */
    private sends: UnansweredSend[] = [];
    private readonly bytesBySender = new Map<string, number>();

    /** All that was sent on the connection, answered or not. */
    getSentBytes(): number {
        return this.sentBytes;
    }

    getAnsweredBytes(): number {
        return this.answeredBytes;
    }

    /** Whether `maxUnansweredBytes` and the bound of the sender both take this many bytes more. */
    hasRoomFor(senderId: string, bytes: number, maxUnansweredBytes: number): boolean {
        return this.sentBytes - this.answeredBytes + bytes <= maxUnansweredBytes &&
            this.getBytesOf(senderId) + bytes <= REPLICA_LINK_MAX_UNANSWERED_BYTES_PER_SENDER;
    }

    /** Of the unanswered bytes, those of one sender. */
    getBytesOf(senderId: string): number {
        return this.bytesBySender.get(senderId) ?? 0;
    }

    recordSent(senderId: string, bytes: number): void {
        this.sentBytes += bytes;
        this.sends.push({ senderId, bytes, sentBytes: this.sentBytes });
        this.bytesBySender.set(senderId, this.getBytesOf(senderId) + bytes);
    }

    /** Records that the peer has read the first `answeredBytes` of all that was sent. */
    recordAnswered(answeredBytes: number): void {
        this.answeredBytes = answeredBytes;
        const firstUnanswered = this.sends.findIndex(({ sentBytes }) => sentBytes > answeredBytes);
        const answeredCount = firstUnanswered === -1 ? this.sends.length : firstUnanswered;
        for (const { senderId, bytes } of this.sends.splice(0, answeredCount)) {
            const remaining = this.getBytesOf(senderId) - bytes;
            if (remaining > 0) {
                this.bytesBySender.set(senderId, remaining);
            }
            else {
                this.bytesBySender.delete(senderId);
            }
        }
    }
}
