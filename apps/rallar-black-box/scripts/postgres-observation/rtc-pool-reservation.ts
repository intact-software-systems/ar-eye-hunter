import { AsyncLocalStorage } from 'node:async_hooks';

import { readLivenessCapture } from './read-liveness-capture.ts';

export type RtcReservationMode = 'shared' | 'generation' | 'renewal';

interface RenewalRoute {
    poolMax: number | null;
    reserved: boolean | null;
}

export const renewalRoutes = new WeakMap<object, RenewalRoute>();
export const rtcDelivery = new AsyncLocalStorage<boolean>();
export const generationReads = new WeakSet<object>();
export const reservedReads = new WeakSet<object>();

export function readReservationMode(env: NodeJS.ProcessEnv): RtcReservationMode {
    if (readRenewalReserve(env)) {
        return 'renewal';
    }
    return readRtcReserve(env) ? 'generation' : 'shared';
}

function readRtcReserve(environment: NodeJS.ProcessEnv): boolean {
    if (environment.RALLAR_BLACK_BOX_RTC_RESERVE === undefined) {
        return false;
    }
    if (
        environment.RALLAR_BLACK_BOX_RTC_RESERVE !== '1' ||
        environment.RALLAR_BLACK_BOX_SCHEDULING_DELAY !== 'dispatch-control' ||
        environment.RALLAR_BLACK_BOX_ANSWER_DELAY !== undefined ||
        environment.RALLAR_BLACK_BOX_RETRY_REPLAY !== undefined ||
        environment.RALLAR_BLACK_BOX_FORMATION_PRESSURE !== undefined ||
        environment.RALLAR_BLACK_BOX_WRITE_PRESSURE !== undefined ||
        environment.RALLAR_BLACK_BOX_GROUP_READ_REPLAY !== undefined
    ) {
        throw new Error('RTC connection reservation requires exclusive dispatch-control');
    }
    return true;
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
        ['RTC_RESERVE', 'HEARTBEAT_DELAY', 'ANSWER_DELAY', 'GROUP_READ_REPLAY', 'RETRY_REPLAY', 'WRITE_PRESSURE']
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
export class RtcPoolReservation {
    private pending?: Promise<Reservation>;
    private readonly acquire: () => Promise<Reservation>;
    private readonly max: number;
    private readonly mode: RtcReservationMode;

    constructor(acquire: () => Promise<Reservation>, max: number, mode: RtcReservationMode) {
        this.acquire = acquire;
        this.max = max;
        this.mode = mode;
    }
    route(query: Query, text: string): boolean {
        const renewal = query.trace && renewalRoutes.get(query.trace);
        if (renewal) {
            if (!/^\s*update\s+rtc_topology_delivery_stream\s+set\s+lease_expires_at\s*=/i.test(text)) {
                return false;
            }
            renewal.poolMax = this.max;
            if (this.mode !== 'renewal') {
                renewal.reserved = false;
                return false;
            }
        }
        else {
            if (
                !rtcDelivery.getStore() ||
                !/^\s*select\s+selector\.selector_ordinal::int as selector_ordinal,/i.test(text) ||
                !/\bfrom runtime_state_store\b/i.test(text)
            ) {
                return false;
            }
            if (query.trace) {
                generationReads.add(query.trace);
            }
            if (this.mode !== 'generation') {
                return false;
            }
        }
        if (this.max < 2) {
            throw new Error('RTC reserve requires a shared pool with at least two slots');
        }
        this.pending ??= this.acquire();
        void this.pending.then((lease) => {
            lease.send(query);
            if (renewal) {
                renewal.reserved = true;
            }
            else if (query.trace) {
                reservedReads.add(query.trace);
            }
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
