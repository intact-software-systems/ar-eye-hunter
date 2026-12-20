import type { ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import { computeALSeqRangeDifference } from '../../../al-contracts/al-seq-range.ts';
import {
    decodeALAdmissionArray,
    decodeALAdmissionCarrier,
    decodeALAdmissionNumber,
    decodeALAdmissionRecord,
    decodeALAdmissionString
} from '../../al-admission-value-validation.ts';
import { decodeALInboundMessageReference } from '../al-inbound-canonical-message.ts';
import type { ALInboundOrderingSkipReason } from './al-inbound-ordering-skip.ts';
import type { ALSessionNotice, ALSessionNoticeTelling } from './al-session-conversation.ts';

const NOTICE_FIELDS = ['fromSeq', 'throughSeq', 'reason', 'carrier', 'message', 'telling'] as const;
const NOTICE_REASONS: ReadonlySet<string> = new Set<ALInboundOrderingSkipReason>([
    'conversation-broken',
    'delivery-unfinished',
    'gave-up',
    'held-message-expired',
    'held-message-lost',
    'held-message-replaced',
    'held-message-refused',
    'started-here'
]);

/**
 * A record's notices with `added` stored beside `kept`: a sequence a notice already holds, told or being told, gets no
 * second notice whatever the reason, so each skip is told once; what is left of an added range is stored in its parts.
 * Every step that adds a notice stores its record's notices through this.
 */
export function toALSessionNoticesAdded(
    kept: readonly ALSessionNotice[],
    added: readonly ALSessionNotice[]
): readonly ALSessionNotice[] {
    const notices = [...kept];
    for (const notice of added) {
        for (const part of toUntoldParts(notice, notices)) {
            notices.push({ ...notice, fromSeq: part.from, throughSeq: part.to });
        }
    }
    notices.sort((left, right) => left.fromSeq - right.fromSeq);
    assertALSessionNoticesApart(notices);
    return notices;
}

/** The parts of `notice`'s range that no notice in `stored` holds. */
function toUntoldParts(notice: ALSessionNotice, stored: readonly ALSessionNotice[]): readonly ALSeqRange[] {
    let untold: readonly ALSeqRange[] = [{ from: notice.fromSeq, to: notice.throughSeq }];
    for (const each of stored) {
        untold = computeALSeqRangeDifference(untold, { from: each.fromSeq, to: each.throughSeq });
    }
    return untold;
}

function isNoticeReason(value: unknown): value is ALInboundOrderingSkipReason {
    return typeof value === 'string' && NOTICE_REASONS.has(value);
}

/** Stored notices are ordered, apart and each a range with a known reason. */
export function decodeALSessionNotices(value: unknown): readonly ALSessionNotice[] {
    const notices = decodeALAdmissionArray(value, (entry): ALSessionNotice => {
        const notice = decodeALAdmissionRecord(entry, NOTICE_FIELDS);
        const reason = notice.reason;
        if (!isNoticeReason(reason)) {
            throw new TypeError('Persisted conversation notice must name a known reason');
        }
        return {
            fromSeq: decodeALAdmissionNumber(notice.fromSeq),
            throughSeq: decodeALAdmissionNumber(notice.throughSeq),
            reason,
            carrier: decodeALAdmissionCarrier(notice.carrier),
            message: decodeALInboundMessageReference(notice.message),
            telling: notice.telling === null ? null : decodeTelling(notice.telling)
        };
    });
    assertALSessionNoticesApart(notices);
    return notices;
}

/** A record's notices are ranges, lowest first and apart: what its decoder reads and every step that adds one keeps. */
function assertALSessionNoticesApart(notices: readonly ALSessionNotice[]): void {
    if (
        notices.some((notice, index) =>
            notice.throughSeq < notice.fromSeq || notice.fromSeq <= (notices[index - 1]?.throughSeq ?? 0)
        )
    ) {
        throw new TypeError('Persisted conversation notices must be ranges, lowest first and apart');
    }
}

function decodeTelling(value: unknown): ALSessionNoticeTelling {
    const telling = decodeALAdmissionRecord(value, ['workerId', 'untilMs']);
    return { workerId: decodeALAdmissionString(telling.workerId), untilMs: decodeALAdmissionNumber(telling.untilMs) };
}
