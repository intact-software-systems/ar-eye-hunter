import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { toALOrderingTrackKey } from '../../../al-contracts/al-runtime.ts';
import type { Timers } from '../../../resilience/timers.ts';
import { scheduleAtDeadline } from '../../../resilience/timing/schedule-at-deadline.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import { retryALInboundLostWrite } from '../admission/retry-al-inbound-lost-write.ts';
import type { ALInboundAdmissionStore } from '../al-inbound-admission-store.ts';
import type { ALSessionDeliveryLease } from './compute-al-session-delivery-lease.ts';

/**
 * How long before a claimed copy's slot ends the page writes the claim's lease, if the app still holds the copy then;
 * a claim made with no more than this left writes it at once. The lease write is one transaction: it took at most
 * 59 ms on IndexedDB, four admissions in flight on two lanes (#1195), so a second leaves it room to land first.
 */
export const AL_SESSION_DELIVERY_LEASE_MARGIN_MS = 1_000;

/**
 * The claim about to hand a message to the app: its row, when its lease ends, and when the row ends, and with it the
 * slot the row owns: at the message's lifetime, or at the page's retention for a message that names none.
 */
export interface ALSessionClaim {
    readonly effectId: string;
    readonly leaseUntilMs: number | undefined;
    readonly rowExpiresAtMs: number;
}

export interface ResolveALSessionClaimLeaseInput {
    readonly orderingObserver: ALOrderingObserver;
    readonly msg: ALMessage;
    readonly claim: ALSessionClaim;
}

/**
 * The lease a session's copy must last, where the claim about to hand it to the app ends after the row it claims, and
 * so after the copy's slot; `undefined` for any other copy and on the WS server, which hand it on as they did, with no
 * further turn.
 */
export function resolveALSessionClaimLease(input: ResolveALSessionClaimLeaseInput): ALSessionDeliveryLease | undefined {
    const { msg, claim } = input;
    const trackKey = toALOrderingTrackKey(msg);
    const seq = msg.ordering?.seq;
    if (
        input.orderingObserver !== 'addressed' || trackKey === undefined || seq === undefined ||
        claim.leaseUntilMs === undefined || claim.leaseUntilMs <= claim.rowExpiresAtMs
    ) {
        return undefined;
    }
    return { trackKey, seq, effectId: claim.effectId, untilMs: claim.leaseUntilMs };
}

/** The lease of a claim whose copy the app now holds: stopped once the app returns it. */
export interface ALSessionDeliveryLeaseRun {
    /**
     * Settles as `handing` does, once `handing` has settled and a lease not yet written is cancelled, or one being
     * written has landed, so the completion follows it.
     */
    stopAfter<T>(handing: Promise<T>): Promise<T>;
}

export interface StartALSessionDeliveryLeaseInput {
    readonly admissionStore: Pick<ALInboundAdmissionStore, 'commitDeliveryLease'>;
    readonly timers: Timers;
    readonly lease: ALSessionDeliveryLease;
    /** When the claimed row, and with it the copy's slot, ends. */
    readonly slotEndsAtMs: number;
    /** The runtime's clock, which the slot's end is stated on. */
    readonly clock: Pick<Timers, 'nowMs'>;
}

/** A claim with no lease left to write, none needed or one already written: the handing settles as it is. */
export const AL_SESSION_DELIVERY_LEASE_NOT_RUNNING: ALSessionDeliveryLeaseRun = { stopAfter: (handing) => handing };

/**
 * Keeps a session's copy as long as the claim that hands it to the app, only while the app holds it: the lease is
 * written `AL_SESSION_DELIVERY_LEASE_MARGIN_MS` before the slot ends, or at once with no more than that left, which
 * answers `retry` where the claimed row no longer owns the slot or the write is lost each time, so the copy is handed
 * to no one. Once the app holds the copy, a write lost each time is made again at once while the slot lasts; one that
 * finds the slot gone, or a store or clock that throws, leaves the copy to end with its slot, as a page that cannot run
 * then does.
 */
export async function startALSessionDeliveryLease(
    input: StartALSessionDeliveryLeaseInput
): Promise<ALSessionDeliveryLeaseRun | 'retry'> {
    const { admissionStore, lease, timers, slotEndsAtMs, clock } = input;
    const writeAtMs = slotEndsAtMs - AL_SESSION_DELIVERY_LEASE_MARGIN_MS;
    if (writeAtMs <= clock.nowMs()) {
        return await commitALSessionDeliveryLease(admissionStore, lease) === 'committed'
            ? AL_SESSION_DELIVERY_LEASE_NOT_RUNNING
            : 'retry';
    }
    const state: { stopped: boolean; cancel: () => void; writing: Promise<void> | undefined; } = {
        stopped: false,
        cancel: () => undefined,
        writing: undefined
    };
    const write = async (): Promise<void> => {
        try {
            const written = await commitALSessionDeliveryLease(admissionStore, lease);
            if (written === 'conflict' && !state.stopped && clock.nowMs() < slotEndsAtMs) {
                state.cancel = timers.schedule(run, 0);
            }
        }
        catch {
            // A store or clock that throws leaves the copy to end with its slot; the handing is not failed for it.
        }
    };
    const run = async (): Promise<void> => {
        state.writing = write();
        await state.writing;
    };
    state.cancel = scheduleAtDeadline(timers, writeAtMs, run);
    return {
        stopAfter: (handing) =>
            handing.finally(async () => {
                state.stopped = true;
                state.cancel();
                await state.writing;
            })
    };
}

/** The lease's write, made again at once while it loses, three attempts in all. */
async function commitALSessionDeliveryLease(
    admissionStore: Pick<ALInboundAdmissionStore, 'commitDeliveryLease'>,
    lease: ALSessionDeliveryLease
): Promise<'committed' | 'gone' | 'conflict'> {
    return await retryALInboundLostWrite({
        attempt: () => admissionStore.commitDeliveryLease(lease),
        isLostWrite: (attempt) => attempt === 'conflict'
    });
}
