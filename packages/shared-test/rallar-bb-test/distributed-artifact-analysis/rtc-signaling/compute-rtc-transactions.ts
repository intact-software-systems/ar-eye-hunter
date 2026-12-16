import { isApiJsonObject, type ApiJsonValue } from '../../../../shared/api/api-json-value.ts';

import { computeDurationSummary, type DurationSummary } from '../mixed-rtc/timing/compute-duration-summary.ts';
import type { RtcSignalingTrace } from './compute-rtc-signaling-trace.ts';
import {
    decodeRtcTransaction,
    indexBackendSamples,
    type BackendSample,
    type RtcTransaction
} from './rtc-transaction.ts';

export interface RtcTransactionInput {
    readonly pools: readonly (readonly ApiJsonValue[])[];
    readonly samples: readonly ApiJsonValue[];
    readonly replicaByAgent: Readonly<Record<string, number>>;
    readonly negotiations: readonly Pick<
        RtcSignalingTrace['negotiations'][number],
        'answerer' | 'offerer' | 'answerTiming'
    >[];
}

export interface RtcTransactionReport {
    readonly replicas: readonly { invalidTransactions: number; owners: OwnerPressure[]; }[];
    readonly answers: readonly AnswerPressure[];
    readonly unmeasuredNegotiations: number;
}

interface OwnerPressure {
    readonly owner: string;
    readonly waitedMs: DurationSummary;
    readonly heldMs: DurationSummary;
    readonly responseMs: DurationSummary;
    readonly totalHeldMs: number;
    readonly samples: Record<string, number>;
}

interface AnswerPressure {
    readonly negotiationIndex: number;
    readonly generation: number;
    readonly submittedAtEpochMs: number;
    readonly outcome: 'missing' | 'unapplied' | 'applied' | 'late';
    readonly sender: Exposure | null;
    readonly recipient: Exposure | null;
}

interface Exposure {
    readonly replica: number;
    readonly acquisitionMs: number;
    readonly heldMs: number;
}

export function computeRtcTransactions(input: RtcTransactionInput): RtcTransactionReport {
    const byPid = indexBackendSamples(input.samples);
    const transactions: RtcTransaction[][] = [];
    const replicas = input.pools.map((pool) => {
        let invalidTransactions = 0;
        const rows: RtcTransaction[] = [];
        transactions.push(rows);
        for (const row of pool) {
            if (!isApiJsonObject(row) || row.kind !== 'transaction') {
                continue;
            }
            const transaction = decodeRtcTransaction(row);
            if (transaction) {
                rows.push(transaction);
            }
            else {
                invalidTransactions++;
            }
        }
        const owners = Array.from(
            Map.groupBy(rows, (row) => row.owner),
            ([owner, group]) => summarizeOwner(owner, group, byPid)
        );
        return { invalidTransactions, owners };
    });
    const answers: AnswerPressure[] = [];
    for (const [negotiationIndex, { answerTiming, answerer, offerer }] of input.negotiations.entries()) {
        if (!answerTiming) {
            continue;
        }
        const {
            generation,
            submittedAtEpochMs,
            receivedAtEpochMs,
            receiptToApplicationMs,
            applicationMinusAnswererRetirementMs
        } = answerTiming;
        answers.push({
            negotiationIndex,
            generation,
            submittedAtEpochMs,
            outcome: receivedAtEpochMs === null ? 'missing' : receiptToApplicationMs === null
                ? 'unapplied'
                : (applicationMinusAnswererRetirementMs ?? 0) > 0
                ? 'late'
                : 'applied',
            sender: exposure(answerer, submittedAtEpochMs),
            recipient: exposure(offerer, submittedAtEpochMs)
        });
    }
    return { replicas, answers, unmeasuredNegotiations: input.negotiations.length - answers.length };

    // Sum connection milliseconds over the same first second even when no receipt was observed.
    // Other work on that replica overlaps the generation. This does not attribute a query to an answer.
    function exposure(agent: string | null, start: number): Exposure | null {
        const replica = agent === null ? undefined : input.replicaByAgent[agent];
        if (replica === undefined || !transactions[replica]) {
            return null;
        }
        let acquisitionMs = 0;
        let heldMs = 0;
        for (const row of transactions[replica]) {
            const acquired = row.atEpochMs - row.heldMs;
            acquisitionMs += overlap(acquired - row.waitedMs, acquired);
            heldMs += overlap(acquired, row.atEpochMs);
        }
        return { replica, acquisitionMs, heldMs };

        function overlap(from: number, to: number): number {
            return Math.max(0, Math.min(start + 1000, to) - Math.max(start, from));
        }
    }
}

function summarizeOwner(owner: string, group: RtcTransaction[], byPid: Map<number, BackendSample[]>): OwnerPressure {
    const samples: Record<string, number> = {};
    for (const row of group) {
        if (row.backendPid === null) {
            continue;
        }
        for (const { at, reason } of byPid.get(row.backendPid) ?? []) {
            if (at > row.atEpochMs - row.heldMs && at < row.atEpochMs) {
                samples[reason] = (samples[reason] ?? 0) + 1;
            }
        }
    }
    return {
        owner,
        samples,
        waitedMs: computeDurationSummary(group.map((row) => row.waitedMs)),
        heldMs: computeDurationSummary(group.map((row) => row.heldMs)),
        responseMs: computeDurationSummary(group.map((row) => row.responseMs)),
        totalHeldMs: group.reduce((sum, row) => sum + row.heldMs, 0)
    };
}
