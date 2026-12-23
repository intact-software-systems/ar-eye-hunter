import { decodeALTraceId } from '@shared/al-contracts/trace/al-trace-id.ts';
import { Either } from '@shared/resilience/Either.ts';

import { RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES } from '../../schema/rallar-black-box-command-fields.ts';
import { decodeAlmRuntimeRecord } from '../decode-alm-runtime-record.ts';
import type { AlmReceivedMessageIdentity } from '../rallar-black-box-alm-result-values.ts';

/**
 * One matched copy's identity, decoded alike from the page's event `data` and from a recorded `received` entry; the
 * left side names the first unusable field.
 */
export function decodeAlmReceivedMessageIdentity(
    value: unknown
): Either<keyof AlmReceivedMessageIdentity, AlmReceivedMessageIdentity> {
    const record = decodeAlmRuntimeRecord(value);
    const { msgId, corrId, seq } = record;
    const traceId = decodeALTraceId(record.traceId).foldRight((id) => id);
    const transport = RALLAR_BLACK_BOX_COMMAND_FIELD_VALUES.messagesCarrierLeg.find((candidate) =>
        candidate === record.transport
    );
    if (typeof msgId !== 'string') {
        return Either.ofLeft('msgId');
    }
    if (traceId === undefined) {
        return Either.ofLeft('traceId');
    }
    if (typeof corrId !== 'string') {
        return Either.ofLeft('corrId');
    }
    if (seq !== undefined && typeof seq !== 'number') {
        return Either.ofLeft('seq');
    }
    return transport === undefined
        ? Either.ofLeft('transport')
        : Either.ofRight({ msgId, traceId, corrId, transport, ...(seq === undefined ? {} : { seq }) });
}
