import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { isALVolatileBestEffortPublication } from '../../al-contracts/publication/is-al-volatile-best-effort-publication.ts';
import { isALLogicalReceiptMode } from '../../al-contracts/validate-al-ack-support.ts';
import { resolveALDeliveryReceiptAlgo } from '../../alm/delivery/resolve-al-delivery-receipt-algo.ts';
import type { ConnectionContext } from '../../websocket/json-web-socket-server.ts';
import type { FullConnectionTrialServerSwitches } from '../full-connection-trial-switches.ts';

/** From here on a connection takes no more live values: what waits before them would outlast their second of life. */
const LIVE_VALUE_LIMIT_BYTES = 8 * 1024;

export namespace WsQueueBoxServerConnectionBacklog {
    /** What the backlog needs to know of a message, worked out once for all its recipients. */
    export interface Message {
        readonly isLiveValue: boolean;
        /** Names a message that is ever sent again for its receipt; undefined for any other. */
        readonly copyKey: string | undefined;
    }

    /** `held-back`: a live value the connection is too full for. `waiting`: its first copy has not left yet. */
    export type Decision = 'write' | 'held-back' | 'waiting';
}

/**
 * What still waits in each connection, and what it therefore does not take. A WebSocket keeps its order and loses
 * nothing while it is open, so a second copy behind a waiting first one brings nobody anything sooner. A receipted
 * message is remembered with the position its copy ends at in the socket's queue, and forgotten once the socket has
 * drained that far, so the memory holds only what waits. It goes with the connection.
 */
export class WsQueueBoxServerConnectionBacklog {
    readonly #switches: FullConnectionTrialServerSwitches;
    /** Each waiting copy and where it ends in the queue, in the order they were written. */
    readonly #waiting = new WeakMap<ConnectionContext, Map<string, number>>();

    constructor(switches: FullConnectionTrialServerSwitches) {
        this.#switches = switches;
    }

    /** Undefined for a message the backlog has no say in. */
    toBacklogMessage(message: ALMessage): WsQueueBoxServerConnectionBacklog.Message | undefined {
        if (!this.#switches.limitsLiveValues && !this.#switches.holdsSecondCopies) {
            return undefined;
        }
        const receiptAlgo = resolveALDeliveryReceiptAlgo(message);
        const isLiveValue = this.#switches.limitsLiveValues && receiptAlgo === 'none' &&
            isALVolatileBestEffortPublication(message);
        const copyKey = this.#switches.holdsSecondCopies && isALLogicalReceiptMode(receiptAlgo)
            ? toCopyKey(message)
            : undefined;
        return isLiveValue || copyKey !== undefined ? { isLiveValue, copyKey } : undefined;
    }

    decide(
        connection: ConnectionContext,
        { isLiveValue, copyKey }: WsQueueBoxServerConnectionBacklog.Message
    ): WsQueueBoxServerConnectionBacklog.Decision {
        if (isLiveValue && (connection.socket.getUnsentBytes?.() ?? 0) >= LIVE_VALUE_LIMIT_BYTES) {
            return 'held-back';
        }
        return copyKey !== undefined && this.dropLeftCopies(connection)?.has(copyKey) === true ? 'waiting' : 'write';
    }

    /** Asked after the write: a copy the socket passed on at once waits nowhere. */
    recordWritten(connection: ConnectionContext, { copyKey }: WsQueueBoxServerConnectionBacklog.Message): void {
        const queuedBytes = connection.socket.getQueuedBytes?.() ?? 0;
        if (copyKey === undefined || queuedBytes <= getDrainedBytes(connection)) {
            return;
        }
        const waiting = this.#waiting.get(connection) ?? new Map<string, number>();
        waiting.set(copyKey, queuedBytes);
        this.#waiting.set(connection, waiting);
    }

    private dropLeftCopies(connection: ConnectionContext): ReadonlyMap<string, number> | undefined {
        const waiting = this.#waiting.get(connection);
        const drainedBytes = getDrainedBytes(connection);
        for (const [copyKey, endsAtBytes] of waiting ?? []) {
            if (endsAtBytes > drainedBytes) {
                break;
            }
            waiting?.delete(copyKey);
        }
        return waiting;
    }
}

function getDrainedBytes({ socket }: ConnectionContext): number {
    return (socket.getQueuedBytes?.() ?? 0) - (socket.getUnsentBytes?.() ?? 0);
}

/** The sender's length first keeps two pairs of ids from making one key. */
function toCopyKey({ id }: ALMessage): string {
    return `${id.senderId.length}:${id.senderId}${id.msgId}`;
}
