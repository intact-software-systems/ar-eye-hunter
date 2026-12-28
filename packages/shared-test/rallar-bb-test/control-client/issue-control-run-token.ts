import type { ControlRunToken } from '../control-snapshots.ts';
import { isJsonRecordValue } from '../schema/json-schema-validation.ts';

import type { RallarBlackBoxControlFetch } from './write-control-final-report.ts';

/** For agents that a person starts and no run ends: a day, as an operator token lasts. */
export const OPEN_ENDED_RUN_TOKEN_TTL_MS = 86_400_000;

export interface ControlRunTokenRequest {
    readonly baseUrl: string;
    readonly runId: string;
    readonly agentId: string;
    /** At least as long as the agent may have to join again. */
    readonly ttlMs: number;
    /** Undefined when nothing cancels the request. */
    readonly signal: AbortSignal | undefined;
}

/** Asks the control server for the token one agent joins one run with. The caller's fetch carries the operator's token. */
export function requestControlRunToken(
    fetchFn: RallarBlackBoxControlFetch,
    { baseUrl, runId, agentId, ttlMs, signal }: ControlRunTokenRequest
): Promise<Response> {
    const path = `/runs/${encodeURIComponent(runId)}/agents/${encodeURIComponent(agentId)}/tokens`;
    return fetchFn(`${baseUrl.trim().replace(/\/+$/, '')}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ttlMs }),
        signal
    });
}

/** Undefined when the answer is no token for this run and agent. */
export function decodeControlRunToken(
    value: unknown,
    { runId, agentId }: Pick<ControlRunTokenRequest, 'agentId' | 'runId'>
): ControlRunToken | undefined {
    if (
        !isJsonRecordValue(value) || value.runId !== runId || value.agentId !== agentId ||
        typeof value.token !== 'string' || value.token.trim().length === 0 ||
        typeof value.issuedAtEpochMs !== 'number' || typeof value.expiresAtEpochMs !== 'number' ||
        !Number.isFinite(value.issuedAtEpochMs) || !Number.isFinite(value.expiresAtEpochMs) ||
        value.expiresAtEpochMs <= value.issuedAtEpochMs
    ) {
        return undefined;
    }
    return {
        runId,
        agentId,
        token: value.token,
        issuedAtEpochMs: value.issuedAtEpochMs,
        expiresAtEpochMs: value.expiresAtEpochMs
    };
}
