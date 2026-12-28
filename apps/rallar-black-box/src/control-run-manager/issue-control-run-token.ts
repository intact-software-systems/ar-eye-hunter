import {
    decodeControlRunToken,
    OPEN_ENDED_RUN_TOKEN_TTL_MS,
    requestControlRunToken
} from '@shared-test/rallar-bb-test/control-client/issue-control-run-token.ts';
import type { ControlRunToken } from '@shared-test/rallar-bb-test/control-snapshots.ts';
import { Either } from '@shared/resilience/Either.ts';

import { toAuthorizationHeaders, type ControlRunRequest } from './control-endpoint-request.ts';
import { createControlHttpFailure, type ControlRequestFailure } from './control-request-failure.ts';

export type ControlRunTokenIssueRequest =
    & ControlRunRequest
    & Readonly<{
        agentId: string;
        /** Undefined when nothing cancels the request. */
        signal: AbortSignal | undefined;
    }>;

/** The token an agent that this page opens joins its run with. Throws when the answer is for another run or agent. */
export async function issueControlRunToken(
    { baseUrl, token: operatorToken, fetchFn, runId, agentId, signal }: ControlRunTokenIssueRequest
): Promise<Either<ControlRequestFailure, ControlRunToken>> {
    const response = await requestControlRunToken(
        (input, init) => {
            const headers = new Headers({ ...toAuthorizationHeaders(operatorToken) });
            new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
            return fetchFn(input, { ...init, headers });
        },
        { baseUrl, runId, agentId, ttlMs: OPEN_ENDED_RUN_TOKEN_TTL_MS, signal }
    );
    if (!response.ok) {
        return Either.ofLeft(createControlHttpFailure(response, await response.text()));
    }
    const token = decodeControlRunToken(await response.json(), { runId, agentId });
    if (token === undefined) {
        throw new Error(`Control token response does not match requested run ${runId} and agent ${agentId}.`);
    }
    return Either.ofRight(token);
}
