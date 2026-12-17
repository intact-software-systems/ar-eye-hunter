import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../../../../../shared/api/api-json-value.ts';

import {
    isNonnegativeInteger,
    isNonnegativeNumber
} from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isOneOf } from '../../artifact-json-value-guards.ts';
import { decodeRtcStatements, type RtcStatement } from './rtc-statement.ts';

export const rtcTransactionOwners = [
    'admin-operations',
    'app-inbox',
    'group-state',
    'topology',
    'rtc-rtt',
    'runtime-state',
    'al-runtime',
    'queuebox',
    'snapshot',
    'unknown'
] as const;

export interface RtcTransaction {
    readonly kind: 'transaction';
    readonly owner: typeof rtcTransactionOwners[number];
    readonly atEpochMs: number;
    readonly backendPid: number | null;
    readonly waitedMs: number;
    readonly heldMs: number;
    readonly responseMs: number;
    readonly queryCount: number;
    readonly statements: readonly RtcStatement[] | null;
    readonly outcome: 'commit' | 'rollback' | 'prepare' | 'unknown';
}

export function decodeRtcTransaction(row: ApiJsonValue): RtcTransaction | undefined {
    if (!isApiJsonObject(row) || row.kind !== 'transaction') {
        return;
    }
    const { owner, atEpochMs, backendPid, waitedMs, heldMs, responseMs, queryCount, outcome } = row;
    if (
        isOneOf(owner, rtcTransactionOwners) && isNonnegativeInteger(atEpochMs) &&
        (backendPid === null || (isNonnegativeInteger(backendPid) && backendPid > 0)) &&
        isNonnegativeNumber(waitedMs) && isNonnegativeNumber(heldMs) && waitedMs + heldMs <= atEpochMs &&
        isNonnegativeNumber(responseMs) && isNonnegativeInteger(queryCount) &&
        isOneOf(outcome, ['commit', 'rollback', 'prepare', 'unknown'] as const)
    ) {
        const statements = decodeRtcStatements(row.statements, queryCount, heldMs);
        if (statements === undefined) {
            return;
        }
        return {
            kind: 'transaction',
            statements,
            owner,
            atEpochMs,
            backendPid,
            waitedMs,
            heldMs,
            responseMs,
            queryCount,
            outcome
        };
    }
}

export interface BackendSample {
    readonly earliest: number;
    readonly latest: number;
    readonly reason: string;
    readonly idle: IdleInterval | undefined;
}

export function indexBackendSamples(rows: readonly ApiJsonValue[]): Map<number, BackendSample[]> {
    const result = new Map<number, BackendSample[]>();
    for (const row of rows) {
        if (!isApiJsonObject(row) || !isNonnegativeNumber(row.atEpochMs) || !Array.isArray(row.sessions)) {
            continue;
        }
        const { requestedAtEpochMs, receivedAtEpochMs, atEpochMs } = row;
        if (
            !isNonnegativeInteger(requestedAtEpochMs) || !isNonnegativeInteger(receivedAtEpochMs) ||
            receivedAtEpochMs < requestedAtEpochMs
        ) {
            continue;
        }
        // The sampler runs on the API host. Its clock brackets the observation,
        // while PostgreSQL's statement timestamp only anchors the offset.
        const earliest = requestedAtEpochMs;
        const latest = receivedAtEpochMs + 1;
        const clock = { atEpochMs, earliest: earliest - atEpochMs, latest: latest - atEpochMs };
        for (const session of row.sessions) {
            if (!isApiJsonObject(session) || !isNonnegativeInteger(session.pid)) {
                continue;
            }
            const { pid, waitType, state } = session;
            const reason = isOneOf(state, ['idle in transaction', 'idle in transaction (aborted)'])
                ? state
                : isOneOf(waitType, [
                        'Client',
                        'IO',
                        'Lock',
                        'LWLock',
                        'BufferPin',
                        'IPC',
                        'Timeout',
                        'Activity',
                        'Extension'
                    ])
                ? waitType
                : state === 'active' && waitType === null
                ? 'active without wait'
                : 'unknown';
            const samples = result.get(pid) ?? [];
            const idle = state === 'idle in transaction'
                ? readIdleInterval(session, clock)
                : undefined;
            samples.push({ earliest, latest, reason, idle });
            result.set(pid, samples);
        }
    }
    return result;
}

interface IdleInterval {
    readonly queryStart: number;
    readonly serverActiveMs: number;
    readonly earliestStart: number;
    readonly latestStart: number;
    readonly earliestEnd: number;
    readonly latestEnd: number;
}

interface ClockOffset {
    readonly atEpochMs: number;
    readonly earliest: number;
    readonly latest: number;
}

function readIdleInterval(
    session: ApiJsonObject,
    { atEpochMs, earliest, latest }: ClockOffset
): IdleInterval | undefined {
    const { queryStartEpochMs, stateChangeEpochMs } = session;
    if (
        !isNonnegativeNumber(queryStartEpochMs) || !isNonnegativeNumber(stateChangeEpochMs) ||
        queryStartEpochMs > stateChangeEpochMs || stateChangeEpochMs > atEpochMs
    ) {
        return;
    }
    return {
        queryStart: queryStartEpochMs,
        serverActiveMs: stateChangeEpochMs - queryStartEpochMs,
        earliestStart: queryStartEpochMs + earliest,
        latestStart: queryStartEpochMs + latest,
        earliestEnd: stateChangeEpochMs + earliest,
        latestEnd: stateChangeEpochMs + latest
    };
}
