import type { ProofDirectMessageKind } from './create-proof-direct-message.mts';
import type { DirectMessageProofSocket } from './direct-message-proof-socket.mts';

/**
 * A sender may send 20 fast messages a second and 40 at once, as any message to a server, and 200 signals a second. So a
 * batch of 200 signals a second, and one of 100 at once to each of three recipients, has as many fast ones as may be.
 */
const SIGNALS_FOR_EACH_FAST_MESSAGE = 10;

export namespace DirectMessageSenders {
    /** `count` and `perSecond` are those of the signals. */
    export type Batch = Omit<DirectMessageProofSocket.Batch, 'kind'>;

    export type Pace = Omit<Batch, 'recipientSessionId'>;

    /** What was sent of each kind. */
    export type Sent = Readonly<Record<ProofDirectMessageKind, readonly DirectMessageProofSocket.SentMessage[]>>;
}

/** Sends every kind of direct message in the same time, each from the socket given for it. */
export class DirectMessageSenders {
    readonly sockets: Readonly<Record<ProofDirectMessageKind, DirectMessageProofSocket>>;

    constructor(sockets: DirectMessageSenders['sockets']) {
        this.sockets = sockets;
    }

    async sendEachKind(batch: DirectMessageSenders.Batch): Promise<DirectMessageSenders.Sent> {
        const [signal, fast] = await Promise.all([this.sendSignals(batch), this.sendFast(batch)]);
        return { signal, ...fast };
    }

    async sendSignals(batch: DirectMessageSenders.Batch): Promise<DirectMessageSenders.Sent['signal']> {
        return await this.sockets.signal.sendMessages({ ...batch, kind: 'signal' });
    }

    /** The fast messages that go with so many signals. */
    async sendFast(batch: DirectMessageSenders.Batch): Promise<Omit<DirectMessageSenders.Sent, 'signal'>> {
        const { count, perSecond } = batch;
        const fast = {
            ...batch,
            count: count / SIGNALS_FOR_EACH_FAST_MESSAGE,
            perSecond: perSecond === undefined ? undefined : perSecond / SIGNALS_FOR_EACH_FAST_MESSAGE
        };
        const [toMember, toRoom] = await Promise.all([
            this.sockets['fast-to-member'].sendMessages({ ...fast, kind: 'fast-to-member' }),
            this.sockets['fast-to-room'].sendMessages({ ...fast, kind: 'fast-to-room' })
        ]);
        return { 'fast-to-member': toMember, 'fast-to-room': toRoom };
    }
}

export function mapEachKind<Value>(
    read: (kind: ProofDirectMessageKind) => Value
): Readonly<Record<ProofDirectMessageKind, Value>> {
    return {
        signal: read('signal'),
        'fast-to-member': read('fast-to-member'),
        'fast-to-room': read('fast-to-room')
    };
}
