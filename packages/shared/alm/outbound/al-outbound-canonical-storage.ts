import { Temporal } from '@js-temporal/polyfill';

import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { toALFreezeComparableMessage } from '../../al-contracts/al-frozen-multicast-audience.ts';
import { decodePersistedALMessageRow } from '../../al-contracts/al-message-persistence-validation.ts';
import type { QueueBoxResourceEntryRepository } from '../../queuebox/queue-box-types.ts';
import { isKeysEqual, type ResourceEntry } from '../../queuebox/ResourceEntry.ts';
import { jsonEquals } from '../../repository/state-utils.ts';
import { Either } from '../../resilience/Either.ts';
import { ALAdmissionCorruptionError } from '../al-admission-decoder.ts';
import type { ALStoredOutboundMessage } from './admission/al-outbound-admission-validation.ts';
import { toALOutboundRequestComparableMessage } from './admission/to-al-outbound-request-comparable-message.ts';
import {
    captureALOutboundCreationExpiry,
    decodeALOutboundCanonicalMessage,
    decodeALOutboundIdentityFact,
    toALOutboundCanonicalKey,
    toALOutboundIdentityEntry,
    toALOutboundIdentityKey,
    toALOutboundMessageReference,
    type ALOutboundMessageReference
} from './al-outbound-canonical-message.ts';

export interface ALOutboundCanonicalReadInput {
    readonly nowMs: () => number;
    readonly queue: Pick<QueueBoxResourceEntryRepository, 'getItem'>;
    /** The store's own work queue, read outside `queue`'s session only when a fact is missing. */
    readonly workQueue: Pick<QueueBoxResourceEntryRepository, 'readExpiryReached'>;
    readonly scope: string;
    readonly message: ALMessage;
    readonly stored: ALStoredOutboundMessage | undefined;
    readonly observedEntry: ResourceEntry | undefined;
}

export interface ALOutboundCanonicalObservation {
    readonly entry: ResourceEntry | undefined;
    readonly message: ALMessage | undefined;
    readonly creationExpiry?: string;
    /**
     * The store's own expiry removed a fact of the message at its deadline while this instance's clock still reads it
     * live: the message is past its deadline, whatever this clock says.
     */
    readonly expiredInStore: boolean;
}

export async function readALOutboundCanonicalMessage(
    input: ALOutboundCanonicalReadInput
): Promise<ALOutboundCanonicalObservation> {
    const key = input.stored?.reference.key ?? input.observedEntry?.key ??
        toALOutboundCanonicalKey(input.scope, input.message);
    const entry = input.observedEntry && isKeysEqual(input.observedEntry.key, key)
        ? input.observedEntry
        : await input.queue.getItem(key);
    const reference = input.stored?.reference ?? (entry
        ? toALOutboundMessageReference(input.scope, entry, decodePersistedALMessageRow(entry))
        : undefined);
    const identity = await input.queue.getItem(toALOutboundIdentityKey(key));
    const unadmittedProducer = input.observedEntry !== undefined && input.stored === undefined &&
        input.observedEntry.key.topicId !== 'AL_OUTBOUND_MESSAGE' && identity === undefined;
    // R = D: a getter may already have evicted a fact at expiry, on this clock or on the store's.
    if (reference !== undefined && reference.expiresAtMs <= input.nowMs()) {
        return { entry, message: undefined, expiredInStore: false };
    }
    const factMissing = !entry || (!identity && !unadmittedProducer);
    if (
        reference !== undefined && factMissing &&
        await readALOutboundReferenceExpiredInStore(input.workQueue, reference)
    ) {
        return { entry, message: undefined, expiredInStore: true };
    }
    if ((identity || input.stored) && !entry) {
        throw new ALAdmissionCorruptionError(JSON.stringify(key), new TypeError('Live canonical payload is missing'));
    }
    if (!reference || !entry) {
        return { entry, message: undefined, expiredInStore: false };
    }
    const message = decodeALOutboundCanonicalMessage(
        reference,
        entry,
        unadmittedProducer
            ? toALOutboundIdentityEntry(reference, entry, captureALOutboundCreationExpiry(input.message))
            : identity
    );
    const creationExpiry = identity
        ? decodeALOutboundIdentityFact(JSON.parse(identity.resource)).creationExpiry
        : captureALOutboundCreationExpiry(input.message);
    if (input.stored && input.stored.creationExpiry !== creationExpiry) {
        throw new ALAdmissionCorruptionError(
            JSON.stringify(key),
            new TypeError('Canonical creation observation differs from stored admission')
        );
    }
    const validated = validateCanonicalReuse(input.message, message, creationExpiry);
    if (validated.left) {
        throw new ALAdmissionCorruptionError(JSON.stringify(key), validated.left);
    }
    return { entry, message, creationExpiry, expiredInStore: false };
}

/**
 * R = D for a reference that reads live on this instance's clock while a canonical or identity fact it needs is
 * missing. The store removes an expired fact on its own clock, which may run ahead of this one, and the identity
 * fact expires at the reference's own expiry, so the fact may have left with that expiry: the store's clock having
 * reached it says so, and the caller answers as past the deadline. Otherwise the fact is lost, which the caller
 * throws as corruption. Only that torn path reads the store's clock; a read whose facts are all present pays nothing.
 */
export async function readALOutboundReferenceExpiredInStore(
    workQueue: Pick<QueueBoxResourceEntryRepository, 'readExpiryReached'>,
    reference: Pick<ALOutboundMessageReference, 'expiresAtMs'>
): Promise<boolean> {
    return await workQueue.readExpiryReached(Temporal.Instant.fromEpochMilliseconds(reference.expiresAtMs));
}

function validateCanonicalReuse(
    original: ALMessage,
    canonical: ALMessage,
    creationExpiry: string | undefined
): Either<TypeError, ALMessage> {
    const sameCreation = creationExpiry === captureALOutboundCreationExpiry(original);
    const observed = sameCreation
        ? {
            ...original,
            qos: canonical.qos === undefined ? undefined : { ...original.qos, expiry: canonical.qos.expiry },
            constraints: { ...original.constraints, expiresAtMs: canonical.constraints?.expiresAtMs }
        }
        : original;
    return jsonEquals(
            observed,
            toALFreezeComparableMessage(observed, toALOutboundRequestComparableMessage(observed, canonical))
        )
        ? Either.ofRight(canonical)
        : Either.ofLeft(new TypeError('Canonical identity has conflicting content'));
}
