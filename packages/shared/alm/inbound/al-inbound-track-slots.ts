import type { ALAdmissionReadSession } from '../al-admission-work-backend.ts';
import type { ALOrderingObserver } from './admission/resolve-al-ordering-observer-role.ts';
import {
    decodeALInboundBufferedSnapshot,
    toALInboundBufferedSlot,
    toALInboundBufferedTrackPrefix,
    type ALStoredInboundBufferedSnapshot
} from './al-inbound-ordering-validation.ts';

/** A read session over one admission namespace's track slots. */
export interface ALInboundTrackSlotSource {
    readonly session: ALAdmissionReadSession;
    readonly namespace: string;
}

/** The slots of a track between the progress and `beforeSeq`, and which tracks the runtime reading them observes. */
export interface ALInboundTrackSlotRange {
    readonly trackKey: string;
    readonly completedThrough: number;
    readonly beforeSeq: number;
    readonly observer: ALOrderingObserver;
}

/** How many sequences above the progress the WS server reads one by one before it lists its track's slots. */
const AL_INBOUND_POINT_READ_SPAN = 8;

export async function readALInboundTrackSlot(
    source: ALInboundTrackSlotSource,
    trackKey: string,
    seq: number
): Promise<ALStoredInboundBufferedSnapshot | undefined> {
    const slot = toALInboundBufferedSlot(source.namespace, trackKey, seq);
    return await source.session.read(slot.key, (value) => decodeALInboundBufferedSnapshot(value, slot));
}

/**
 * The first slot that `find` answers for, with its answer. A session lists the track's slots and asks in listed order,
 * whatever their sequence. The WS server asks only for the slots between the progress and `beforeSeq`, lowest first: it
 * reads the first `AL_INBOUND_POINT_READ_SPAN` sequences one by one and lists only past them, so a run of copies
 * released past sequences with no stored slot costs each delivery a few reads, not a list of the run (D1106).
 */
export async function findALInboundTrackSlotAbove<T>(
    source: ALInboundTrackSlotSource,
    range: ALInboundTrackSlotRange,
    find: (slot: ALStoredInboundBufferedSnapshot) => Promise<T | undefined>
): Promise<T | undefined> {
    const serving = range.observer === 'every-track';
    const listedFromSeq = serving
        ? Math.min(range.completedThrough + 1 + AL_INBOUND_POINT_READ_SPAN, range.beforeSeq)
        : range.completedThrough + 1;
    for (let seq = range.completedThrough + 1; seq < listedFromSeq; seq += 1) {
        const slot = await readALInboundTrackSlot(source, range.trackKey, seq);
        const found = slot === undefined ? undefined : await find(slot);
        if (found !== undefined) {
            return found;
        }
    }
    if (serving && listedFromSeq >= range.beforeSeq) {
        return undefined;
    }
    const listed = (await readALInboundTrackSlots(source, range.trackKey))
        .filter((slot) => !serving || (listedFromSeq <= slot.seq && slot.seq < range.beforeSeq))
        .sort((left, right) => serving ? left.seq - right.seq : 0);
    for (const slot of listed) {
        const found = await find(slot);
        if (found !== undefined) {
            return found;
        }
    }
    return undefined;
}

async function readALInboundTrackSlots(
    source: ALInboundTrackSlotSource,
    trackKey: string
): Promise<readonly ALStoredInboundBufferedSnapshot[]> {
    const prefix = toALInboundBufferedTrackPrefix(source.namespace, trackKey);
    const slots = await source.session.list(
        prefix,
        (value, key) => decodeALInboundBufferedSnapshot(value, { trackKey, prefix, key })
    );
    return slots.map((slot) => slot.value);
}
