import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '../../al-contracts/al-message-persistence-validation.ts';
import { PersistenceWriteExpiredError } from '../../persistence/persistence-write-deadline.ts';
import { EntityStatus, type ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import { jsonEquals } from '../../repository/state-utils.ts';
import { Either } from '../../resilience/Either.ts';
import { ALAdmissionCorruptionError } from '../al-admission-decoder.ts';
import type { ALAdmissionWorkBackend } from '../al-admission-work-backend.ts';
import { ALAdmissionBackendConflictError } from '../ALAdmissionBackendConflictError.ts';
import type { ALDeliveryAdmissionVerdict } from '../delivery/al-delivery-lifecycle.ts';
import type {
    ALOutboundAdmissionStore,
    ALOutboundPreparedMessageDecoder
} from './admission/al-outbound-admission-store.ts';
import {
    captureALOutboundPolicy,
    type ALOutboundCapturedPolicy
} from './admission/al-outbound-admission-validation.ts';
import {
    readALOutboundCanonicalFactSlots,
    readALOutboundCanonicalWrites,
    writeALOutboundCanonicalFacts,
    type ALOutboundCanonicalFactWrite
} from './admission/al-outbound-canonical-fact-writes.ts';
import { toALOutboundMessageReference, type ALOutboundMessageReference } from './al-outbound-canonical-message.ts';
import {
    computeALOutboundWorkEntry,
    decodeALOutboundWorkEntry,
    isPendingALOutboundWork,
    toALOutboundWorkKey
} from './al-outbound-work-entry.ts';
import type { ComputeALOutboundDispatchInput } from './compute-al-outbound-dispatch.ts';
import { toALOutboundEffectId } from './to-al-outbound-effect-id.ts';

export interface ALOutboundPendingAdmission<TPrepared> {
    readonly kind: 'admit-message';
    readonly message: ALOutboundMessageReference;
    readonly policy: ALOutboundCapturedPolicy;
    readonly preparedMessages: readonly TPrepared[];
    /**
     * Whom each copy serves, as its plan stated at planning time, so a replay (after a reload too) records what a first
     * admission would; `null` when the plan stated none, as the server's plans do.
     */
    readonly servedRecipientPeerIds: readonly (readonly string[])[] | null;
}

export interface RetainALOutboundPendingAdmissionInput<TPrepared> {
    readonly canonicalEntry: ResourceEntry;
    readonly creationExpiry: string;
    readonly payload: ALOutboundPendingAdmission<TPrepared>;
}

export function toALOutboundPendingAdmissionId(message: ALOutboundMessageReference): string {
    return toALOutboundEffectId(['admit-message', message.senderId, message.identity]);
}

export function toALOutboundPendingControlId(msg: ALMessage): string {
    return toALOutboundEffectId(['admit-control', msg.id.senderId, msg.id.msgId, msg.payload.typeId]);
}

export interface ReadALOutboundPendingDispatchInput<TPrepared> {
    readonly admissionStore: ALOutboundAdmissionStore<TPrepared>;
    readonly decodePrepared: ALOutboundPreparedMessageDecoder<TPrepared>;
    readonly nowMs: () => number;
    readonly dispatch: ComputeALOutboundDispatchInput<TPrepared>;
}

/** What a first send decides from the pending admission retained for its own message. */
export interface ALOutboundPendingDispatchVerdict {
    readonly verdict: ALDeliveryAdmissionVerdict;
    readonly entries: readonly ResourceEntry[];
    readonly reason: string | undefined;
}

export interface ALOutboundPendingAdmissionStorage<TPrepared> {
    readonly backend: ALAdmissionWorkBackend;
    readonly namespace: string;
    readonly nowMs: () => number;
    readonly decodePrepared: ALOutboundPreparedMessageDecoder<TPrepared>;
}

/**
 * A first send that finds the pending admission retained for its own message answers from it rather
 * than committing again: `pending` while the row waits, `skipped` once it terminated, and `failed`
 * when the retained admission captured another message or, for an explicit plan, another policy.
 */
export async function readALOutboundPendingDispatch<TPrepared>(
    input: ReadALOutboundPendingDispatchInput<TPrepared>
): Promise<ALOutboundPendingDispatchVerdict | undefined> {
    const { read, options, outboxEntry } = input.dispatch;
    const retained = read.canonicalEntry;
    if (input.dispatch.intent !== 'enqueue' || options.pendingAdmission || !retained || read.sentSnapshot) {
        return undefined;
    }
    const { admissionStore } = input;
    const reference = toALOutboundMessageReference(admissionStore.canonicalScope, outboxEntry, read.msg);
    const entry = await admissionStore.readWork(
        toALOutboundWorkKey(admissionStore.namespace, toALOutboundPendingAdmissionId(reference))
    );
    if (!entry || reference.expiresAtMs <= input.nowMs()) {
        return undefined;
    }
    const pending = decodeALOutboundWorkEntry(entry, admissionStore.namespace, {
        decodePrepared: input.decodePrepared,
        message: read.msg
    }).payload;
    if (
        pending.kind !== 'admit-message' || !jsonEquals(pending.message, reference) ||
        (options.explicitPlan && (!jsonEquals(pending.policy, captureALOutboundPolicy(read.plan)) ||
            !jsonEquals(pending.preparedMessages, read.plan.preparedMessages)))
    ) {
        const reason = 'Pending outbound admission differs from the supplied captured plan';
        return { verdict: { kind: 'failed', detail: reason }, entries: [], reason };
    }
    if (isPendingALOutboundWork(entry)) {
        return { verdict: { kind: 'pending' }, entries: [retained], reason: undefined };
    }
    const reason = 'Pending admission has already terminated';
    return {
        verdict: { kind: 'skipped', reason: 'pending-terminated', detail: reason },
        entries: [retained],
        reason
    };
}

/** This queue-only write owns a failed first admission; it never writes admission metadata. */
export async function retainALOutboundPendingAdmission<TPrepared>(
    storage: ALOutboundPendingAdmissionStorage<TPrepared>,
    input: RetainALOutboundPendingAdmissionInput<TPrepared>
): Promise<'pending' | 'conflict' | 'expired'> {
    const { backend, namespace, nowMs } = storage;
    const canonical = { ...input.canonicalEntry, status: EntityStatus.COMPLETED };
    const facts = await readALOutboundCanonicalWrites({
        queue: backend.workQueue,
        workQueue: backend.workQueue,
        scope: input.payload.message.scope,
        entry: canonical,
        claimed: undefined,
        creationExpiry: input.creationExpiry,
        activatePendingCanonical: false,
        nowMs
    });
    const entry = computeALOutboundWorkEntry({
        namespace,
        effectId: toALOutboundPendingAdmissionId(input.payload.message),
        payload: input.payload,
        observedAtMs: nowMs(),
        retryAtMs: nowMs(),
        expireAtTimestamp: input.payload.message.expiresAtMs
    });
    const expected = await backend.workQueue.getItem(entry.key);
    if (input.payload.message.expiresAtMs <= nowMs()) {
        return 'expired';
    }
    const preparedRead = {
        decodePrepared: storage.decodePrepared,
        message: decodePersistedALMessage(canonical.resource)
    };
    const payload = decodeALOutboundWorkEntry(entry, namespace, preparedRead).payload;
    const existing = expected ? decodeALOutboundWorkEntry(expected, namespace, preparedRead).payload : undefined;
    const validated = validatePendingObservation(payload, existing);
    if (validated.left) {
        throw new ALAdmissionCorruptionError(JSON.stringify(entry.key), validated.left);
    }
    if (expected && !isPendingALOutboundWork(expected)) {
        return 'conflict';
    }
    const writes = [...facts, { entry, expected, claimed: undefined, replaceExisting: false, expiredInStore: false }];
    try {
        const result = await backend.write(
            async (tx) => writeALOutboundCanonicalFacts(tx, await readALOutboundCanonicalFactSlots(tx, writes), nowMs),
            input.payload.message.expiresAtMs
        );
        return result === 'expired' ? 'expired' : 'pending';
    }
    catch (error) {
        if (error instanceof PersistenceWriteExpiredError) {
            return 'expired';
        }
        if (!(error instanceof ALAdmissionBackendConflictError)) {
            throw error;
        }
        return await readRacedPendingOwner(storage, writes, input.payload.message.expiresAtMs);
    }
}

function validatePendingObservation<T>(candidate: T, existing: T | undefined): Either<TypeError, T> {
    return existing === undefined || jsonEquals(candidate, existing)
        ? Either.ofRight(candidate)
        : Either.ofLeft(new TypeError('Pending outbound identity has conflicting captured admission'));
}

async function readRacedPendingOwner(
    storage: Pick<ALOutboundPendingAdmissionStorage<never>, 'backend' | 'nowMs'>,
    writes: readonly ALOutboundCanonicalFactWrite[],
    expiresAtMs: number
): Promise<'pending' | 'conflict' | 'expired'> {
    const { backend, nowMs } = storage;
    const current = await Promise.all(writes.map((write) => backend.workQueue.getItem(write.entry.key)));
    if (expiresAtMs <= nowMs()) {
        return 'expired';
    }
    const pending = current.at(-1);
    if (!pending || !isPendingALOutboundWork(pending)) {
        return 'conflict';
    }
    const owned = writes.every((write, index) => {
        const row = current[index];
        return row !== undefined && row.typeId === write.entry.typeId &&
            row.resource === write.entry.resource && row.audit.expiryTs.equals(write.entry.audit.expiryTs);
    });
    return owned ? 'pending' : 'conflict';
}
