import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type {
    ALOutboundRuntimeStores,
    ALOutboundSettlementEmitter
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    AL_OUTBOUND_WORK_LEASE_MS,
    toALOutboundWorkType
} from '@shared/alm/outbound/al-outbound-work-entry.ts';
import type { ALOutboundControlAdmission } from '@shared/alm/outbound/control/al-outbound-control-admission.ts';
import { ALOutboundReceiptAdmission } from '@shared/alm/outbound/control/al-outbound-receipt-admission.ts';
import type { ALOutboundRecipientAuthentication } from '@shared/alm/outbound/control/read-al-outbound-recipient-proof.ts';
import { ALOutboundOrderingReportAdmission } from '@shared/alm/outbound/server-control/al-outbound-ordering-report-admission.ts';
import { createLimitedALWorkLeaseRecovery } from '@shared/alm/work/al-work-lease-recovery.ts';
import { createALWorkQueuePort, type ALWorkQueuePort } from '@shared/alm/work/al-work-queue-port.ts';

export interface TestALOutboundWorkPortInput<TPrepared> extends ALOutboundRuntimeStores<TPrepared> {
    readonly nowMs: () => number;
    /** Foreign queue types the owner also claims; empty for a scope that only runs its own work. */
    readonly dequeueTypes?: ReadonlySet<string>;
    /** The already-guarded settlement sink the runtime hands its control admission; a test may drop it. */
    readonly settlements?: ALOutboundSettlementEmitter;
}

export interface TestALOutboundControlAdmissionInput<TPrepared> extends TestALOutboundWorkPortInput<TPrepared> {
    /** The carrier the controls a test admits arrive on, as the runtime of that carrier would stamp them. */
    readonly carrier: ALDeliveryCarrier;
    /**
     * How the admission authenticates a recipient's control; each test states the pairing its carrier's composition
     * uses.
     */
    readonly recipientAuthentication: ALOutboundRecipientAuthentication;
}

/**
 * The outbound work port a test owns directly, with the lease, work types, lease-sweep limiters and
 * deterministic jitter the runtime composes. It lives here rather than in `packages/tests` because the root
 * `tsconfig.json` excludes that project, so a new required field on the port fails to compile here
 * instead.
 */
export function createTestALOutboundWorkPort<TPrepared>(
    input: TestALOutboundWorkPortInput<TPrepared>
): ALWorkQueuePort {
    return createALWorkQueuePort({
        queue: input.workQueue,
        workTypes: new Set([
            toALOutboundWorkType(input.admissionStore.namespace),
            ...input.dequeueTypes ?? []
        ]),
        leaseMs: AL_OUTBOUND_WORK_LEASE_MS,
        nowMs: input.nowMs,
        random: () => 0.5,
        leaseRecovery: createLimitedALWorkLeaseRecovery(AL_OUTBOUND_WORK_LEASE_MS, input.nowMs())
    });
}

export function createTestALOutboundControlAdmission<TPrepared>(
    input: TestALOutboundControlAdmissionInput<TPrepared>
): ALOutboundControlAdmission<TPrepared> {
    return input.admissionStore.createControlAdmission({
        port: createTestALOutboundWorkPort(input),
        clock: { nowMs: input.nowMs },
        settlements: input.settlements ?? (() => {}),
        carrier: input.carrier,
        recipientAuthentication: input.recipientAuthentication,
        hopPeerIds: undefined,
        relayPeerId: undefined
    });
}

/**
 * Server receipts admitted over the store as another runtime of it admits them -- another tab of the session, or
 * another server instance -- beside the batch of the runtime a test drives, which admits its own arrivals in that
 * batch's turns.
 */
export function createTestALOutboundReceiptAdmission<TPrepared>(
    input: TestALOutboundControlAdmissionInput<TPrepared>
): ALOutboundReceiptAdmission<TPrepared> {
    return new ALOutboundReceiptAdmission({
        admissionStore: input.admissionStore,
        clock: { nowMs: input.nowMs },
        settlements: input.settlements ?? (() => {}),
        diagnostics: undefined,
        pendingControls: createTestALOutboundControlAdmission(input)
    });
}

/** Ordering reports admitted over the store as another runtime of it admits them, as `createTestALOutboundReceiptAdmission`. */
export function createTestALOutboundOrderingReportAdmission<TPrepared>(
    input: TestALOutboundControlAdmissionInput<TPrepared>
): ALOutboundOrderingReportAdmission<TPrepared> {
    return new ALOutboundOrderingReportAdmission({
        admissionStore: input.admissionStore,
        clock: { nowMs: input.nowMs },
        diagnostics: undefined,
        pendingControls: createTestALOutboundControlAdmission(input)
    });
}
