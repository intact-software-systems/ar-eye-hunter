import { AsyncLocalStorage } from 'node:async_hooks';

import { readLivenessCapture } from './read-liveness-capture.ts';
import { isRenewingLease } from './topology-health/observe-topology-health.ts';

export type RtcReservationMode = 'shared' | 'generation' | 'renewal';

interface RenewalRoute {
    poolMax: number | null;
    reserved: boolean | null;
}

export const renewalRoutes = new WeakMap<object, RenewalRoute>();
export const rtcDelivery = new AsyncLocalStorage<boolean>();
export const generationReads = new WeakSet<object>();
export const reservedReads = new WeakSet<object>();

interface Admission {
    readonly job: object;
    readonly leaseWaitMs: number;
    readonly protected: boolean;
}

const leases = new WeakMap<object, Admission>();
export const batchAdmissions = new WeakMap<object, Admission>();

export function recordLeaseAssignment(lease: object, admission: Admission): void {
    leases.set(lease, admission);
}

const renewalUpdate = /^\s*update\s+rtc_topology_delivery_stream\s+set\s+lease_expires_at\s*=/i;
const statementScope = new AsyncLocalStorage<'generation' | 'renewal'>();

function isGenerationRead(text: string): boolean {
    return !!rtcDelivery.getStore() &&
        /^\s*select\s+selector\.selector_ordinal::int as selector_ordinal,/i.test(text) &&
        /\bfrom runtime_state_store\b/i.test(text);
}

export function withRtcStatement<T, Args extends [] | [object]>(
    text: string,
    run: (...args: Args) => T,
    ...args: Args
): T {
    if (isRenewingLease() && renewalUpdate.test(text)) {
        return statementScope.run('renewal', run, ...args);
    }
    return isGenerationRead(text) ? statementScope.run('generation', run, ...args) : run(...args);
}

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
    private available = Promise.resolve();
    private readonly acquire: () => Promise<Reservation>;
    private readonly max: number;
    private readonly mode: RtcReservationMode;

    constructor(acquire: () => Promise<Reservation>, max: number, mode: RtcReservationMode) {
        this.acquire = acquire;
        this.max = max;
        this.mode = mode;
    }

    // Keep the deadline setting and application SQL together on the same connection.
    borrowBatch(): Promise<Reservation> | undefined {
        if (this.mode !== statementScope.getStore()) {
            return;
        }
        const queued = performance.now();
        const previous = this.available;
        const next = Promise.withResolvers<void>();
        this.available = next.promise;
        return previous.then(async () => {
            try {
                const lease = await this.reserve();
                recordLeaseAssignment(lease, { job: {}, leaseWaitMs: performance.now() - queued, protected: true });
                return { ...lease, release: next.resolve };
            }
            catch (error) {
                next.resolve();
                throw error;
            }
        });
    }

    private reserve(): Promise<Reservation> {
        if (this.max < 2) {
            throw new Error('RTC reserve requires a shared pool with at least two slots');
        }
        if (!this.pending) {
            const attempt = this.acquire();
            this.pending = attempt;
            void attempt.catch(() => {
                if (this.pending === attempt) {
                    this.pending = undefined;
                }
            });
        }
        return this.pending;
    }

    private classify(query: Query, text: string): 'generation' | 'renewal' | undefined {
        const renewal = query.trace && renewalRoutes.get(query.trace);
        if (renewal) {
            if (!renewalUpdate.test(text)) {
                return;
            }
            renewal.poolMax = this.max;
            renewal.reserved = false;
            return 'renewal';
        }
        if (!isGenerationRead(text)) {
            return;
        }
        if (query.trace) {
            generationReads.add(query.trace);
        }
        return 'generation';
    }

    observeBatch(lease: object, query: Query, parts: readonly { built: { text: string; }; }[]): void {
        const admission = leases.get(lease);
        if (
            !query.trace || !admission || parts.length !== 2 ||
            !/^\s*select\s+set_config\('statement_timeout'/i.test(parts[0].built.text)
        ) {
            return;
        }
        leases.delete(lease);
        batchAdmissions.set(query.trace, admission);
        if (this.classify(query, parts[1].built.text) && admission.protected) {
            this.recordReservation(query);
        }
    }

    private recordReservation(query: Query): void {
        const renewal = query.trace && renewalRoutes.get(query.trace);
        if (renewal) {
            renewal.reserved = true;
        }
        else if (query.trace) {
            reservedReads.add(query.trace);
        }
    }

    route(query: Query, text: string): boolean {
        if (this.classify(query, text) !== this.mode) {
            return false;
        }
        void this.reserve().then((lease) => {
            lease.send(query);
            this.recordReservation(query);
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
