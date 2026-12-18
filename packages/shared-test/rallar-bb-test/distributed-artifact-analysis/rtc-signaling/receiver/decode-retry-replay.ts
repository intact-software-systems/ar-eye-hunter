import { isApiJsonObject, type ApiJsonValue } from '../../../../../shared/api/api-json-value.ts';
import {
    isNonnegativeInteger,
    isNonnegativeNumber
} from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import type { RetryReplayHold, RetryReplayReport } from './retry-replay-report.ts';

function readHold(value: ApiJsonValue | undefined): RetryReplayHold | null | undefined {
    if (value === null) {
        return null;
    }
    if (!isApiJsonObject(value) || Object.keys(value).length !== 4) {
        return;
    }
    const { startedAtEpochMs, releasedAtEpochMs, requestedMs, heldMs } = value;
    if (
        isNonnegativeInteger(startedAtEpochMs) && isNonnegativeInteger(releasedAtEpochMs) &&
        isNonnegativeInteger(requestedMs) && isNonnegativeNumber(heldMs)
    ) {
        return { startedAtEpochMs, releasedAtEpochMs, requestedMs, heldMs };
    }
}

export interface CompleteReplay extends RetryReplayReport {
    retryOfferGeneration: number;
    retryAnswerGeneration: number;
    retryOfferHold: RetryReplayHold;
    retryAnswerHold: RetryReplayHold;
}

export function decodeRetryReplay(
    journal: string,
    mode: RetryReplayReport['mode']
): CompleteReplay | 'invalidJournals' | 'partial' | 'unselected' {
    let row: ApiJsonValue;
    try {
        row = JSON.parse(journal);
    }
    catch {
        return 'invalidJournals';
    }
    if (row === null) {
        return 'unselected';
    }
    if (!isApiJsonObject(row) || Object.keys(row).length !== 8 || row.mode !== mode) {
        return 'invalidJournals';
    }
    const {
        firstOfferGeneration,
        firstAnswerGeneration,
        suppressedAtEpochMs,
        retryOfferGeneration,
        retryAnswerGeneration
    } = row;
    const retryOfferHold = readHold(row.retryOfferHold);
    const retryAnswerHold = readHold(row.retryAnswerHold);
    if (
        !isNonnegativeInteger(firstOfferGeneration) || !isNonnegativeInteger(firstAnswerGeneration) ||
        !isNonnegativeInteger(suppressedAtEpochMs) ||
        (retryOfferGeneration !== null && !isNonnegativeInteger(retryOfferGeneration)) ||
        (retryAnswerGeneration !== null && !isNonnegativeInteger(retryAnswerGeneration)) ||
        retryOfferHold === undefined || retryAnswerHold === undefined
    ) {
        return 'invalidJournals';
    }
    if (retryOfferGeneration === null || retryAnswerGeneration === null || !retryOfferHold || !retryAnswerHold) {
        return 'partial';
    }
    return {
        mode,
        firstOfferGeneration,
        firstAnswerGeneration,
        suppressedAtEpochMs,
        retryOfferGeneration,
        retryAnswerGeneration,
        retryOfferHold,
        retryAnswerHold
    };
}
