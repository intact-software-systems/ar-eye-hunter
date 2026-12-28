import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import type { EventMatchRequest } from '@shared/api/matchmaking/event-match.ts';
import {
    decodeMatchmakingMutationResult,
    type MatchmakingMutationResult,
    type MatchmakingRefusal,
    type MatchmakingRequest
} from '@shared/api/matchmaking/matchmaking-request.ts';
import { decodeMatchmakingSnapshot, type MatchmakingSnapshot } from '@shared/api/matchmaking/matchmaking-snapshot.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { Command } from '@shared/cache/Command.ts';

import { readApiBaseUrl } from '../api-client-config.ts';
import type { AuthenticatedResource } from '../api/authenticated-resource.ts';
import { readApiView } from '../api/read-api-view.ts';
import { sendApiHttpRequest } from '../api/send-api-http-request.ts';
import type { RallarMatchmaking } from './rallar-matchmaking.ts';

interface MatchmakingEndpoint {
    readonly baseUrl: string;
    readonly path: string;
}

const REFUSAL_MESSAGES: Readonly<Record<MatchmakingRefusal, string>> = {
    unauthorized: 'Sign in again to find players.',
    'search-not-current': 'Your search changed. Review its current state before continuing.',
    'party-required': 'Search with your party, or leave it to search alone.',
    'party-changed': 'Your party changed. Review its roster before searching again.',
    'party-leader-required': 'Only the party leader can start a group search.',
    'party-member-away': 'Everyone in your party must be present before searching.',
    'opponents-unavailable': 'This game cannot match your party size. Change your roster or choose an ordinary search.',
    'search-capacity': 'Matchmaking is busy. Please try a new search shortly.',
    'search-ended': 'This search has ended. Start a new search to find players.'
};

export const matchmakingHttpApi: RallarMatchmaking.Api = {
    async read(attempt) {
        return decodeMatchmakingSnapshot(await readMatchmakingView(matchmakingEndpoint(attempt.scope), attempt));
    },
    change(attempt) {
        return writeMatchmakingRequest(matchmakingEndpoint(attempt.scope), attempt);
    }
};

export function readMatchmakingView(
    endpoint: MatchmakingEndpoint,
    { session, signal }: AuthenticatedResource.ReadInput
) {
    return readApiView({ timeoutMs: 10000, ...endpoint, session, signal });
}

export function writeMatchmakingRequest(
    { baseUrl, path }: MatchmakingEndpoint,
    { request, requestId, session, signal }: AuthenticatedResource.ChangeInput<MatchmakingRequest | EventMatchRequest>
) {
    return new Command(async (attemptSignal) => {
        const response = await sendApiHttpRequest({
            baseUrl,
            path: toApiMutationRequestPath(path, requestId),
            method: 'POST',
            body: request,
            options: { authSession: session, signal: attemptSignal }
        });
        return decodeMatchmakingMutationResult(response);
    }, { signal, timeoutMs: 15000, maxAttempts: 2, errorOnNull: true }).run();
}

export function resolveMatchmakingResult(
    result: MatchmakingMutationResult,
    attempt: AuthenticatedResource.ChangeInput<MatchmakingRequest | EventMatchRequest>
): string | null {
    assertMatchmakingAccountScope(result, attempt);
    if (result.requestId !== attempt.requestId) {
        throw new TypeError('Matchmaking result belongs to another request');
    }
    if (attempt.session.guestRoom) {
        if (result.code === 'unauthorized') {
            return 'Return to your party as host before searching again.';
        }
        if (result.code === 'opponents-unavailable') {
            return 'This party cannot join that activity. Check your party size or choose another activity.';
        }
    }
    return result.code === null ? null : REFUSAL_MESSAGES[result.code];
}

export function assertMatchmakingAccountScope(
    value: Pick<MatchmakingSnapshot, 'scope' | 'principalId'>,
    attempt: AuthenticatedResource.ReadInput
): void {
    if (!isSameGroupScope(value.scope, attempt.scope) || value.principalId !== attempt.session.clientId) {
        throw new TypeError('Matchmaking response belongs to another account or scope');
    }
}

export function matchmakingEndpoint(scope: StateScope, groupId?: string): MatchmakingEndpoint {
    const path = '/api/matchmaking/apps/' + encodeURIComponent(scope.applicationId) + '/workspaces/' +
        encodeURIComponent(scope.workspaceId);
    return {
        baseUrl: readApiBaseUrl(),
        path: groupId === undefined ? path : path + '/gatherings/' + encodeURIComponent(groupId)
    };
}
