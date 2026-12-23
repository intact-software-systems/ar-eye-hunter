import type { ClientSnapshot } from '@shared/api/client-types.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import { readApiBaseUrl } from '../api-client-config.ts';
import { sendApiHttpRequest, type ApiMutationRequestOptions } from '../api/send-api-http-request.ts';
import { defaultStateScope, toStateScopeHttpPath } from '../api/state-http-path.ts';
import type { HeartbeatStateClientSessionBody } from '../api/state-mutation-http-contracts.ts';

export interface HeartbeatStateClientSessionHttpInput {
    readonly principalId: string;
    readonly clientInstanceId: string;
    readonly sessionId: string;
    readonly request: HeartbeatStateClientSessionBody;
    readonly options: ApiMutationRequestOptions;
    readonly scope?: StateScope;
}

export async function heartbeatStateClientSession(
    input: HeartbeatStateClientSessionHttpInput
): Promise<ClientSnapshot> {
    const scope = input.scope ?? defaultStateScope();
    const clientPath = `${toStateScopeHttpPath(scope)}/clients/${encodeURIComponent(input.principalId)}`;
    const instancePath = `${clientPath}/instances/${encodeURIComponent(input.clientInstanceId)}`;
    const heartbeatPath = `${instancePath}/sessions/${encodeURIComponent(input.sessionId)}/heartbeat`;
    return await sendApiHttpRequest<HeartbeatStateClientSessionBody, ClientSnapshot>({
        baseUrl: readApiBaseUrl(),
        path: toApiMutationRequestPath(heartbeatPath, input.options.requestId),
        method: 'POST',
        body: input.request,
        options: input.options
    });
}
