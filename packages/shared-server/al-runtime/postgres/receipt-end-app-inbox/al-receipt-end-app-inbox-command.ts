/**
 * VARIANT ONLY: branch `claude/alm-receipt-end-variant`, which never merges. It measures a receipt's end through
 * AppInbox against today's direct write, and is deleted after the ruling.
 */
import type { ALReceiptRecordEndPort } from '@shared/alm/receipt-record/al-receipt-record-end-port.ts';
import { toALReceiptRecordHeadKey } from '@shared/alm/receipt-record/al-receipt-record-keys.ts';
import {
    decodeALReceiptRecordHead,
    type ALReceiptRecordEndedHead
} from '@shared/alm/receipt-record/al-receipt-record-rows.ts';
import type { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';
import { toWsQueueBoxServerEndedReceiptControlId } from '@shared/services/ws-queue-box-server/receipt/to-ws-queue-box-server-receipt-control.ts';

import type { AppInboxEnqueueInput } from '../../../rallar-system/app-inbox/app-inbox-contracts.ts';
import { encodeAppInboxResult } from '../../../rallar-system/app-inbox/app-inbox-registration-codecs.ts';
import { encodeJsonWireValue, type JsonWireValue } from '../../../rallar-system/protocol/json-wire-identity.ts';

/**
 * An app-owned type: the platform's closed list of AppInbox types needs no entry. It is the entries' topic too: the
 * handler registry registers each type as the topic its reader claims.
 */
export const AL_RECEIPT_END_APP_INBOX_TYPE = 'app:alm:receipt-end';

/** Which head to end: no clock and no trigger, so every caller ending one head writes one logical command. */
export interface ALReceiptEndAppInboxCommand {
    readonly namespace: string;
    readonly originPeerId: string;
    readonly msgId: string;
}

/** A handler that finds the head ended or not due on its fresh read answers `conflict`. */
export type ALReceiptEndAppInboxResult =
    | Readonly<{ kind: 'ended'; head: ALReceiptRecordEndedHead; }>
    | ALReceiptRecord.HeadAbsent
    | ALReceiptRecord.Conflict;

/**
 * The entry of one head's end. Its resource is the head's ended-receipt control id with the record's namespace after
 * it, so two records on one database never share a key (the queue key bounds a longer one by its hash); its context
 * is the head's deadline.
 */
export function toALReceiptEndAppInboxEnqueue(
    namespace: string,
    input: ALReceiptRecordEndPort.Input
): AppInboxEnqueueInput {
    const { ref, deadlineAtMs } = input;
    const command: ALReceiptEndAppInboxCommand = { namespace, originPeerId: ref.originPeerId, msgId: ref.msgId };
    return {
        type: AL_RECEIPT_END_APP_INBOX_TYPE,
        topicId: AL_RECEIPT_END_APP_INBOX_TYPE,
        resourceId: `${toWsQueueBoxServerEndedReceiptControlId(ref)}:${namespace}`,
        contextId: `deadline:${deadlineAtMs}`,
        data: encodeJsonWireValue(command, 'AL receipt end command'),
        traceId: crypto.randomUUID()
    };
}

export function decodeALReceiptEndAppInboxCommand(value: JsonWireValue): ALReceiptEndAppInboxCommand {
    const record = requireRecord(value, 'AL receipt end command');
    const { namespace, originPeerId, msgId } = record;
    if (typeof namespace !== 'string' || typeof originPeerId !== 'string' || typeof msgId !== 'string') {
        throw new TypeError('AL receipt end command must name a namespace, an origin and a message');
    }
    return { namespace, originPeerId, msgId };
}

export function encodeALReceiptEndAppInboxResult(result: ALReceiptEndAppInboxResult): JsonWireValue {
    return encodeAppInboxResult(result, 'AL receipt end result');
}

/** The ended head is decoded as a stored head is, under the key it is stored at. */
export function toALReceiptEndAppInboxResultDecoder(
    command: ALReceiptEndAppInboxCommand
): (value: JsonWireValue) => ALReceiptEndAppInboxResult {
    return (value) => {
        const record = requireRecord(value, 'AL receipt end result');
        if (record.kind === 'head-absent' || record.kind === 'conflict') {
            return { kind: record.kind };
        }
        if (record.kind !== 'ended') {
            throw new TypeError('AL receipt end result has no known kind');
        }
        const head = decodeALReceiptRecordHead(record.head, toALReceiptRecordHeadKey(command.namespace, command));
        if (head.phase === 'open') {
            throw new TypeError('AL receipt end result names an open head');
        }
        return { kind: 'ended', head };
    };
}

function requireRecord(value: JsonWireValue, label: string): Readonly<Record<string, JsonWireValue>> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError(`${label} must be an object`);
    }
    return value as Readonly<Record<string, JsonWireValue>>;
}
