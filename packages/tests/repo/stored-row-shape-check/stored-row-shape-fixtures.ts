import type { StoredRowStore } from '../../../../scripts/stored-row-shape-check/stored-row-shape-registry.ts';

export const SLOT_PATH = 'packages/shared/alm/inbound/al-inbound-ordering-validation.ts';
export const SLOT_DECODER = `${SLOT_PATH}#decodeALInboundBufferedSnapshot`;
export const VERSION_PATH = 'packages/shared/alm/open-indexed-db-admission-database.ts';

export const ADMISSION_STORE: StoredRowStore = {
    id: 'alm-browser-admission',
    paths: ['packages/shared/alm/', 'packages/shared/queuebox/indexed-db-queue-box-entry-codec.ts'],
    primitives: '^decode(?:ALAdmission|StoredResourceEntry)',
    fieldListPrimitive: 'decodeALAdmissionRecord',
    version: { path: VERSION_PATH, symbol: 'AL_ADMISSION_SCHEMA_ID' }
};

export const SCHEMA_ID_BEFORE = 'export const AL_ADMISSION_SCHEMA_ID = \'rallar-alm-2026-12-lease-order\';\n';
export const SCHEMA_ID_AFTER = 'export const AL_ADMISSION_SCHEMA_ID = \'rallar-alm-2026-12-slot-until\';\n';

/** #1195's parent (`e8f7246718^`): an owned slot's `delivery` holds its effect id only. Excerpt. */
export const PR_1195_BASE = `
export const AL_INBOUND_BUFFERED_SLOT_FIELDS = [
    'trackKey',
    'seq',
    'carrier',
    'copyCarriers',
    'completesThrough'
] as const;

export function decodeALInboundBufferedSnapshot(
    value: unknown,
    slot: ALInboundBufferedSlot
): ALStoredInboundBufferedSnapshot {
    const snapshot = decodeALAdmissionRecord(value, AL_INBOUND_BUFFERED_SLOT_FIELDS, ['delivery']);
    const trackKey = decodeALAdmissionString(snapshot.trackKey);
    const seq = decodeALAdmissionNumber(snapshot.seq);
    if (snapshot.delivery === undefined) {
        return { trackKey, seq };
    }
    const delivery = decodeALAdmissionRecord(snapshot.delivery, ['effectId']);
    return {
        trackKey,
        seq,
        delivery: { effectId: decodeALAdmissionString(delivery.effectId) }
    };
}
`;

/** #1195 (`e8f7246718`): the same decoder also requires \`delivery.untilMs\`. Excerpt. */
export const PR_1195_HEAD = `
export const AL_INBOUND_BUFFERED_SLOT_FIELDS = [
    'trackKey',
    'seq',
    'carrier',
    'copyCarriers',
    'completesThrough'
] as const;

export function decodeALInboundBufferedSnapshot(
    value: unknown,
    slot: ALInboundBufferedSlot
): ALStoredInboundBufferedSnapshot {
    const snapshot = decodeALAdmissionRecord(value, AL_INBOUND_BUFFERED_SLOT_FIELDS, ['delivery']);
    const trackKey = decodeALAdmissionString(snapshot.trackKey);
    const seq = decodeALAdmissionNumber(snapshot.seq);
    if (snapshot.delivery === undefined) {
        return { trackKey, seq };
    }
    const delivery = decodeALAdmissionRecord(snapshot.delivery, ['effectId', 'untilMs']);
    return {
        trackKey,
        seq,
        delivery: {
            effectId: decodeALAdmissionString(delivery.effectId),
            untilMs: decodeALAdmissionNumber(delivery.untilMs)
        }
    };
}
`;

/** #869's parent (`9145696cc5^`): the slot's fields are listed inline and hold no copy carriers. Excerpt. */
export const PR_869_BASE = `
export function decodeALInboundBufferedSnapshot(
    value: unknown,
    slot: ALInboundBufferedSlot
): ALStoredInboundBufferedSnapshot {
    const snapshot = decodeALAdmissionRecord(
        value,
        ['trackKey', 'seq', 'message', 'plan', 'carrier', 'completesThrough'],
        ['delivery']
    );
    const carrier = decodeALAdmissionCarrier(snapshot.carrier);
    const completesThrough = decodeALAdmissionNumber(snapshot.completesThrough);
    return { carrier, completesThrough };
}
`;

/**
 * #869 (`9145696cc5`): the field list moves into \`AL_INBOUND_BUFFERED_SLOT_FIELDS\` and gains \`copyCarriers\`, which two
 * new same-file helpers decode. Excerpt.
 */
export const PR_869_HEAD = `
export const AL_INBOUND_BUFFERED_SLOT_FIELDS = [
    'trackKey',
    'seq',
    'message',
    'plan',
    'carrier',
    'copyCarriers',
    'completesThrough'
] as const;

export function decodeALInboundBufferedSnapshot(
    value: unknown,
    slot: ALInboundBufferedSlot
): ALStoredInboundBufferedSnapshot {
    const snapshot = decodeALAdmissionRecord(value, AL_INBOUND_BUFFERED_SLOT_FIELDS, ['delivery']);
    const carrier = decodeALAdmissionCarrier(snapshot.carrier);
    const copyCarriers = decodeALAdmissionArray(snapshot.copyCarriers, decodeBufferedCopyCarrier);
    if (
        copyCarriers[0]?.carrier !== carrier ||
        new Set(copyCarriers.map(toBufferedCopyKey)).size !== copyCarriers.length
    ) {
        throw new TypeError('Persisted buffered copy carriers must name the slot carrier first, each pair once');
    }
    const completesThrough = decodeALAdmissionNumber(snapshot.completesThrough);
    return { carrier, copyCarriers, completesThrough };
}

function toBufferedCopyKey(copy: ALInboundBufferedCopyCarrier): string {
    return JSON.stringify([copy.carrier, copy.ackToPeerId]);
}

function decodeBufferedCopyCarrier(value: unknown): ALInboundBufferedCopyCarrier {
    const copy = decodeALAdmissionRecord(value, ['carrier', 'ackToPeerId']);
    return {
        carrier: decodeALAdmissionCarrier(copy.carrier),
        ackToPeerId: copy.ackToPeerId === null ? null : decodeALAdmissionString(copy.ackToPeerId)
    };
}
`;
