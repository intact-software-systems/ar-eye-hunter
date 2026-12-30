import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { isALVolatileBestEffortPublication } from '../../al-contracts/publication/is-al-volatile-best-effort-publication.ts';
import { isALLogicalReceiptMode } from '../../al-contracts/validate-al-ack-support.ts';
import { resolveALDeliveryReceiptAlgo } from '../../alm/delivery/resolve-al-delivery-receipt-algo.ts';
import type { ConnectionContext } from '../../websocket/json-web-socket-server.ts';
import type { FullConnectionTrialServerSwitches } from '../full-connection-trial-switches.ts';

/** From here on a connection takes no more live values: what waits before them would outlast their second of life. */
const LIVE_VALUE_LIMIT_BYTES = 8 * 1024;

/**
 * What still waits in each connection, and what it therefore does not take. A WebSocket keeps its order and loses
 * nothing while it is open, so a second copy behind a waiting first one brings nobody anything sooner. Remembered are
 * the receipted messages written while a connection held bytes unsent, until it holds none: only those are ever sent
 * again. The memory is bounded by what the runtime lets one connection hold, and goes with the connection.
 */
export class WsQueueBoxServerConnectionBacklog {
    readonly #switches: FullConnectionTrialServerSwitches;
    readonly #waiting = new WeakMap<ConnectionContext, Set<string>>();

    constructor(switches: FullConnectionTrialServerSwitches) {
        this.#switches = switches;
    }

    /** Whether `message` is a live value that asked for no receipt and the connection holds too much before it. */
    refusesLiveValue(connection: ConnectionContext, message: ALMessage): boolean {
        return this.#switches.limitsLiveValues && getUnsentBytes(connection) >= LIVE_VALUE_LIMIT_BYTES &&
            isALVolatileBestEffortPublication(message) && resolveALDeliveryReceiptAlgo(message) === 'none';
    }

    /** Whether a copy of `message` was written since the connection was last seen, at a message's write, to hold nothing. */
    holdsCopy(connection: ConnectionContext, message: ALMessage): boolean {
        const waiting = this.#waiting.get(connection);
        if (waiting === undefined) {
            return false;
        }
        if (getUnsentBytes(connection) === 0) {
            this.#waiting.delete(connection);
            return false;
        }
        return waiting.has(toCopyKey(message));
    }

    /** Asked after the write: a connection that holds nothing then has passed the copy on already. */
    recordWritten(connection: ConnectionContext, message: ALMessage): void {
        if (
            !this.#switches.holdsSecondCopies || getUnsentBytes(connection) === 0 ||
            !isALLogicalReceiptMode(resolveALDeliveryReceiptAlgo(message))
        ) {
            return;
        }
        const waiting = this.#waiting.get(connection) ?? new Set<string>();
        waiting.add(toCopyKey(message));
        this.#waiting.set(connection, waiting);
    }
}

function getUnsentBytes(connection: ConnectionContext): number {
    return connection.socket.getUnsentBytes?.() ?? 0;
}

/** The sender's length first keeps two pairs of ids from making one key. */
function toCopyKey({ id }: ALMessage): string {
    return `${id.senderId.length}:${id.senderId}${id.msgId}`;
}
