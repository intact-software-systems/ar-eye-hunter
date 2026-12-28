import type { ControlRunToken } from '@shared-test/rallar-bb-test/control-snapshots.ts';

import { issueControlRunToken } from '../../control-run-manager/issue-control-run-token.ts';
import type { ControlAuthorizedEndpoint } from './control-authorized-transport.ts';

type IssueRunTokenInput = Readonly<{
    runId: string;
    agentId: string;
    signal?: AbortSignal;
}>;

export type RecipeConsoleControlAgentLaunchApi = Readonly<{
    issueRunToken(input: IssueRunTokenInput): Promise<ControlRunToken>;
}>;

export function createRecipeConsoleControlAgentLaunchApi(
    input: Readonly<{
        baseUrl: string;
        endpoint: ControlAuthorizedEndpoint;
    }>
): RecipeConsoleControlAgentLaunchApi {
    return {
        async issueRunToken({ runId, agentId, signal }) {
            const { baseUrl, endpoint } = input;
            const issued = await endpoint.response(
                (fetchFn) => issueControlRunToken({ baseUrl, token: undefined, fetchFn, runId, agentId, signal }),
                signal
            );
            return issued.value;
        }
    };
}
