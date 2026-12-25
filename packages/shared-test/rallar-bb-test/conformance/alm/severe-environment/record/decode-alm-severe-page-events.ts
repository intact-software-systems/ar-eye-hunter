import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { RallarBlackBoxTestRecord } from '../../../../rallar-black-box-test-contracts.ts';
import {
    decodeFiniteNumber,
    decodeNonBlankText,
    decodeRecord
} from '../../../../runtime/decode-runtime-result-values.ts';

/** The result of each command a page ran, its recipe's own among them. */
export const ALM_SEVERE_COMMAND_RESULT_TOPIC = 'rallar.bb.command.result';
/** What a page's inbound admission decided of each message, among other things. */
export const ALM_SEVERE_INBOUND_TOPIC = 'rallar.browser.alm.inbound_diagnostics';
/** Each step of a page's way back is a topic of its own. */
export const ALM_SEVERE_REJOIN_TOPIC_PREFIX = 'rallar.browser.rejoin.';

/** One event of a page as its log recorded it. */
export interface AlmSeverePageEvent {
    readonly agentId: string;
    /** The page's own clock, which is the machine's. */
    readonly atEpochMs: number;
    readonly topic: string;
    /** Absent for an event of no command. */
    readonly commandId: string | undefined;
    readonly payload: RallarBlackBoxTestRecord;
    /** What the page's runtime stated; empty for an event that stated nothing. */
    readonly data: RallarBlackBoxTestRecord;
}

/** The rows that are events of a page. The control server's own rows, which hold no topic, are not among them. */
export function decodeAlmSeverePageEvents(rows: readonly ApiJsonValue[]): readonly AlmSeverePageEvent[] {
    return rows.flatMap((row) => {
        const record = decodeRecord(row);
        const value = decodeRecord(record.value);
        const agentId = decodeNonBlankText(record.agentId);
        const atEpochMs = decodeFiniteNumber(record.atEpochMs);
        const topic = decodeNonBlankText(value.topic);
        if (agentId === undefined || atEpochMs === undefined || topic === undefined) {
            return [];
        }
        const payload = decodeRecord(value.payload);
        return [{
            agentId,
            atEpochMs,
            topic,
            commandId: decodeNonBlankText(value.commandId),
            payload,
            data: decodeRecord(payload.data)
        }];
    });
}
