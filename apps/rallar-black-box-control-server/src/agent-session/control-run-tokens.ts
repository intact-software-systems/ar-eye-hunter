import {
    signRallarBlackBoxRunToken,
    verifyRallarBlackBoxRunToken,
    type RallarBlackBoxRunTokenSubject
} from '@shared-server/http/black-box-run-token.ts';
import type { ControlRunToken } from '@shared-test/rallar-bb-test/control-snapshots.ts';

import type { ControlRunState } from '../control-service-state.ts';

export interface ControlRunTokenRequest {
    readonly runId: string;
    readonly agentId: string;
    readonly ttlMs: number;
}

export interface IssueControlRunTokenInput {
    readonly run: ControlRunState;
    readonly request: ControlRunTokenRequest;
    readonly secret: string;
    readonly tokenId: string;
    readonly nowEpochMs: number;
}

export interface ValidateControlRunTokenInput {
    /** Undefined when the server holds no run of that name. */
    readonly run: ControlRunState | undefined;
    readonly agentId: string;
    /** Undefined when the agent sent none. */
    readonly token: string | undefined;
    readonly secret: string;
    readonly nowEpochMs: number;
}

/** Signs a token for the agent and notes on the run that it was issued. */
export function issueControlRunToken(
    { run, request: { agentId, ttlMs }, secret, tokenId, nowEpochMs }: IssueControlRunTokenInput
): ControlRunToken {
    const issued = { agentId, issuedAtEpochMs: nowEpochMs, expiresAtEpochMs: nowEpochMs + Math.max(1, ttlMs) };
    const token = signRallarBlackBoxRunToken({ ...issued, secret, tokenId, subject: toRunTokenSubject(run, agentId) });
    run.issuedRunTokens.push(issued);
    run.issuedRunTokenStateRevision += 1;
    return { ...issued, runId: run.runId, token };
}

/** Whether a token issued to the agent is within its time to live. */
export function hasActiveControlRunToken(
    run: ControlRunState | undefined,
    agentId: string,
    nowEpochMs: number
): boolean {
    return run?.issuedRunTokens
        .some((token) => token.agentId === agentId && token.expiresAtEpochMs > nowEpochMs) ?? false;
}

export function isValidControlRunToken(
    { run, agentId, token, secret, nowEpochMs }: ValidateControlRunTokenInput
): boolean {
    return run !== undefined && verifyRallarBlackBoxRunToken({
                token,
                secret,
                subject: toRunTokenSubject(run, agentId),
                nowEpochMs
            }).right !== undefined;
}

function toRunTokenSubject(run: ControlRunState, agentId: string): RallarBlackBoxRunTokenSubject {
    return { runId: run.runId, agentId, runCreatedAtEpochMs: run.createdAtEpochMs };
}
