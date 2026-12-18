import { AsyncLocalStorage } from 'node:async_hooks';

export const rtcDelivery = new AsyncLocalStorage<boolean>();
export const generationReads = new WeakSet<object>();
export const reservedReads = new WeakSet<object>();

export function readRtcReserve(environment: NodeJS.ProcessEnv): boolean {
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

interface Query {
    readonly trace?: object;
    reject(error: Error): void;
}
interface Reservation {
    send(query: Query): void;
    release(): void;
}

// The driver supplies its own reserve lease. No second pool or change in connection limit.
// This is the unleased readRuntimeStateBatch selector used by readCurrentSnapshot during relay.
export class RtcPoolReservation {
    private pending?: Promise<Reservation>;
    private readonly acquire: () => Promise<Reservation>;
    private readonly max: number;
    private readonly enabled: boolean;

    constructor(acquire: () => Promise<Reservation>, max: number, enabled: boolean) {
        this.acquire = acquire;
        this.max = max;
        this.enabled = enabled;
    }
    route(query: Query, text: string): boolean {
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
        if (!this.enabled) {
            return false;
        }
        if (this.max < 2) {
            throw new Error('RTC reserve requires a shared pool with at least two slots');
        }
        this.pending ??= this.acquire();
        void this.pending.then((lease) => {
            if (query.trace) {
                reservedReads.add(query.trace);
            }
            lease.send(query);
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
