import type { ALMessage } from '../../../../al-contracts/al-contract.ts';
import { decodePersistedALMessageRow } from '../../../../al-contracts/al-message-persistence-validation.ts';
import type { ResourceEntry } from '../../../../queuebox/ResourceEntry.ts';
import { ALAdmissionCorruptionError } from '../../../al-admission-decoder.ts';
import type { ALAdmissionReadSession } from '../../../al-admission-work-backend.ts';
import { decodeALOutboundWorkEntry, toALOutboundWorkKey } from '../../al-outbound-work-entry.ts';
import type { ALOutboundAdmissionReads } from '../al-outbound-admission-reads.ts';
import type { ALStoredOutboundMessage } from '../al-outbound-admission-validation.ts';

/**
 * A send row a stored message's dispatches wrote, as a read found it: with the recipients it serves (`null`: every
 * recipient the message's row records), or gone.
 */
export type ALOutboundStoredSend =
    | Readonly<{ effectId: string; observed: ResourceEntry; servedRecipientPeerIds: readonly string[] | null; }>
    | Readonly<{ effectId: string; observed: undefined; }>;

/** A stored message's canonical row and the sends its `sendEffectIds` name; no send is read without the canonical row. */
export interface ALOutboundStoredSends {
    readonly canonical: ResourceEntry | undefined;
    readonly sends: readonly ALOutboundStoredSend[];
}

/** The admission reads a message's sends take: the pair's namespace and decoder, and its queue reads. */
export type ALOutboundStoredSendReads<TPrepared> = Pick<
    ALOutboundAdmissionReads<TPrepared>,
    'namespace' | 'decodePrepared' | 'readQueueItem'
>;

/** The canonical row of one of the pair's sent rows, then one read per send row it names, in one read session. */
export async function readALOutboundStoredSends<TPrepared>(
    reads: ALOutboundStoredSendReads<TPrepared>,
    session: ALAdmissionReadSession,
    stored: ALStoredOutboundMessage
): Promise<ALOutboundStoredSends> {
    const canonical = await reads.readQueueItem(session, stored.reference.key);
    if (canonical === undefined) {
        return { canonical, sends: [] };
    }
    const message = decodePersistedALMessageRow(canonical);
    const sends = await Promise.all(
        stored.sendEffectIds.map((effectId) => readStoredSend({ reads, session, effectId, message }))
    );
    return { canonical, sends };
}

/** One send row's read: the message whose canonical row decodes its prepared copy. */
interface ALOutboundStoredSendRead<TPrepared> {
    readonly reads: ALOutboundStoredSendReads<TPrepared>;
    readonly session: ALAdmissionReadSession;
    readonly effectId: string;
    readonly message: ALMessage;
}

async function readStoredSend<TPrepared>(input: ALOutboundStoredSendRead<TPrepared>): Promise<ALOutboundStoredSend> {
    const { reads, session, effectId, message } = input;
    const observed = await reads.readQueueItem(session, toALOutboundWorkKey(reads.namespace, effectId));
    if (observed === undefined) {
        return { effectId, observed };
    }
    const { payload } = decodeALOutboundWorkEntry(observed, reads.namespace, {
        decodePrepared: reads.decodePrepared,
        message
    });
    if (payload.kind !== 'send-prepared') {
        throw new ALAdmissionCorruptionError(JSON.stringify(observed.key), new TypeError('A send row is no send'));
    }
    return { effectId, observed, servedRecipientPeerIds: payload.servedRecipientPeerIds };
}
