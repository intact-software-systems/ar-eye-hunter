import { readLivenessCapture } from './read-liveness-capture.ts';

export type RenewalReservationMode = 'shared' | 'renewal';

interface RenewalRoute {
    poolMax: number | null;
    reserved: boolean | null;
}

export const renewalRoutes = new WeakMap<object, RenewalRoute>();

export function readReservationMode(env: NodeJS.ProcessEnv): RenewalReservationMode {
    return readRenewalReserve(env) ? 'renewal' : 'shared';
}

function readRenewalReserve(env: NodeJS.ProcessEnv): boolean {
    if (env.RALLAR_BLACK_BOX_RENEWAL_RESERVE === undefined) {
        return false;
    }
    const pressure = env.RALLAR_BLACK_BOX_FORMATION_PRESSURE;
    if (
        env.RALLAR_BLACK_BOX_RENEWAL_RESERVE !== '1' || !readLivenessCapture(env) ||
        (pressure !== undefined && pressure !== 'sustained' && pressure !== 'stalls') ||
        env.RALLAR_BLACK_BOX_RESTART_C === 'true' ||
        ['HEARTBEAT_DELAY', 'ANSWER_DELAY', 'GROUP_READ_REPLAY', 'RETRY_REPLAY', 'WRITE_PRESSURE']
            .some((key) => env['RALLAR_BLACK_BOX_' + key] !== undefined)
    ) {
        throw new Error('Renewal reservation requires isolated liveness capture');
    }
    return true;
}

interface Query {
    readonly trace?: object;
    reject(error: Error): void;
}
interface Reservation {
    send(query: Query): void;
    release(): void;
}

// The driver supplies its own reserve lease. No second pool or change in connection limit.
export class RenewalPoolReservation {
    private pending?: Promise<Reservation>;
    private readonly acquire: () => Promise<Reservation>;
    private readonly max: number;
    private readonly mode: RenewalReservationMode;

    constructor(acquire: () => Promise<Reservation>, max: number, mode: RenewalReservationMode) {
        this.acquire = acquire;
        this.max = max;
        this.mode = mode;
    }
    route(query: Query, text: string): boolean {
        const renewal = query.trace && renewalRoutes.get(query.trace);
        if (!renewal || !/^\s*update\s+rtc_topology_delivery_stream\s+set\s+lease_expires_at\s*=/i.test(text)) {
            return false;
        }
        renewal.poolMax = this.max;
        if (this.mode !== 'renewal') {
            renewal.reserved = false;
            return false;
        }
        if (this.max < 2) {
            throw new Error('The renewal reserve requires a shared pool with at least two slots');
        }
        this.pending ??= this.acquire();
        void this.pending.then((lease) => {
            lease.send(query);
            renewal.reserved = true;
        }).catch((error: Error) => query.reject(error));
        return true;
    }
    async release(): Promise<void> {
        const lease = this.pending;
        this.pending = undefined;
        // The waiting queries already observe a rejected acquisition. No lease exists to release then.
        if (lease) {
            await lease.then((connection) => connection.release(), () => undefined);
        }
    }
}
