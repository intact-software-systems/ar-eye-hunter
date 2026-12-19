import { decodeALTraceId } from '../../../shared/al-contracts/trace/al-trace-id.ts';
import { isApiJsonObject, type ApiJsonObject } from '../../../shared/api/api-json-value.ts';

import {
    computeDurationSummary,
    type DurationSummary
} from '../distributed-artifact-analysis/mixed-rtc/timing/compute-duration-summary.ts';

export const LOGIN_PHASES = [
    'ingressMs',
    'lookupMs',
    'admissionMs',
    'verificationMs',
    'sessionIssueMs',
    'responseMs',
    'otherMs'
] as const;

export interface LoginTimingReport {
    readonly scope: 'api-journal';
    readonly loginRecords: number;
    readonly httpPosts: number;
    readonly missingTraceRecords: number;
    readonly duplicateTraces: number;
    readonly incompleteTraces: number;
    readonly inconsistentTraces: number;
    readonly paired: number;
    readonly failed: number;
    readonly durationMs: DurationSummary;
    readonly phases: Readonly<Record<string, DurationSummary>>;
}

interface Trace {
    login?: ApiJsonObject;
    post?: ApiJsonObject;
    duplicate: boolean;
}

function loginSide(record: ApiJsonObject): 'login' | 'post' | undefined {
    if (record.component === 'auth' && record.operation === 'login') {
        return 'login';
    }
    if (
        record.component === 'http' && record.operation === 'request' && record.method === 'POST' &&
        typeof record.path === 'string' && /^\/api\/auth\/login\/requests\/[^/]+$/.test(record.path)
    ) {
        return 'post';
    }
    return undefined;
}

function collectLoginTraces(records: Iterable<ApiJsonObject>) {
    const traces = new Map<string, Trace>();
    const counts = { loginRecords: 0, httpPosts: 0, missingTraceRecords: 0 };
    for (const record of records) {
        const side = loginSide(record);
        if (!side) {
            continue;
        }
        counts[side === 'login' ? 'loginRecords' : 'httpPosts']++;
        const traceId = decodeALTraceId(record.traceId).right;
        if (!traceId) {
            counts.missingTraceRecords++;
            continue;
        }
        const trace: Trace = traces.get(traceId) ?? { duplicate: false };
        trace.duplicate ||= trace[side] !== undefined;
        trace[side] = record;
        traces.set(traceId, trace);
    }
    return { traces, counts };
}

function summarizePhase(logins: readonly ApiJsonObject[], phase: string): DurationSummary {
    const values: number[] = [];
    for (const login of logins) {
        const duration = isApiJsonObject(login.details) ? login.details[phase] : undefined;
        if (typeof duration === 'number') {
            values.push(duration);
        }
    }
    return computeDurationSummary(values);
}

/** The sanitized journal can cover other traffic. No agent or run identity is inferred from a login. */
export function computeLoginTiming(records: Iterable<ApiJsonObject>): LoginTimingReport {
    const { traces, counts } = collectLoginTraces(records);
    const excluded = { duplicateTraces: 0, incompleteTraces: 0, inconsistentTraces: 0 };
    const logins: ApiJsonObject[] = [];
    const durations: number[] = [];
    for (const { login, post, duplicate } of traces.values()) {
        if (duplicate) {
            excluded.duplicateTraces++;
        }
        else if (!login || !post) {
            excluded.incompleteTraces++;
        }
        else if (
            typeof login.durationMs !== 'number' || login.durationMs !== post.durationMs ||
            typeof login.httpStatus !== 'number' || login.httpStatus < 100 || login.httpStatus !== post.httpStatus ||
            login.status !== post.status || login.status !== (login.httpStatus >= 400 ? 'error' : 'ok')
        ) {
            excluded.inconsistentTraces++;
        }
        else {
            logins.push(login);
            durations.push(login.durationMs);
        }
    }
    return {
        scope: 'api-journal',
        ...counts,
        ...excluded,
        paired: logins.length,
        failed: logins.filter((login) => login.status === 'error').length,
        durationMs: computeDurationSummary(durations),
        phases: Object.fromEntries(LOGIN_PHASES.map((phase) => [phase, summarizePhase(logins, phase)]))
    };
}
