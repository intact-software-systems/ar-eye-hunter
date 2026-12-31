import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import {
    decodePartyOffers,
    decodePartyOfferSettingsResponse,
    type PartyOffers,
    type PartyOfferSettingsResponse
} from '@shared/api/parties/party-offer.ts';
import { decodePartyMutationResult } from '@shared/api/parties/party-request.ts';
import { decodePartyView } from '@shared/api/parties/party-view.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { Command } from '@shared/cache/Command.ts';

import { readApiBaseUrl } from '../api-client-config.ts';
import type { AuthenticatedResource } from '../api/authenticated-resource.ts';
import { readApiView } from '../api/read-api-view.ts';
import { sendApiHttpRequest } from '../api/send-api-http-request.ts';
import type { RallarParty } from './rallar-party.ts';

export const partyHttpApi: RallarParty.Api = {
    async read(input) {
        return decodePartyView(await readParty(input, ''));
    },
    async change({ scope, request, requestId, session, signal }) {
        return await new Command(async (attemptSignal) => {
            const response = await sendApiHttpRequest({
                baseUrl: readApiBaseUrl(),
                path: toApiMutationRequestPath(partyPath(scope), requestId),
                method: 'POST',
                body: request,
                options: { authSession: session, signal: attemptSignal }
            });
            return decodePartyMutationResult(response);
        }, { signal, timeoutMs: 15000, maxAttempts: 2, errorOnNull: true }).run();
    }
};

export async function readPartyOffers(input: AuthenticatedResource.ReadInput): Promise<PartyOffers> {
    return decodePartyOffers(await readParty(input, '/offers'));
}

export async function readPartyOfferSettings(
    input: AuthenticatedResource.ReadInput
): Promise<PartyOfferSettingsResponse> {
    const response = decodePartyOfferSettingsResponse(await readParty(input, '/offer-settings'));
    if (response.settings && !isSameGroupScope(response.settings.ref, input.scope)) {
        throw new TypeError('Party offer belongs to another scope');
    }
    return response;
}

function readParty(
    { scope, session, signal }: AuthenticatedResource.ReadInput,
    suffix: '' | '/offers' | '/offer-settings'
) {
    return readApiView({
        timeoutMs: 10000,
        baseUrl: readApiBaseUrl(),
        path: partyPath(scope) + suffix,
        session,
        signal
    });
}

function partyPath(scope: StateScope): string {
    return `/api/parties/apps/${encodeURIComponent(scope.applicationId)}/workspaces/${
        encodeURIComponent(scope.workspaceId)
    }`;
}
