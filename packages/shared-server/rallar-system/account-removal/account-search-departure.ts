import { Either } from '@shared/resilience/Either.ts';

import type { RuntimeStateRepositoryLike } from '../../runtime-state/runtime-state-repository.ts';
import type { AppInboxFailure } from '../app-inbox/app-inbox-failure.ts';
import { decodeClientPrincipalStorageKey } from '../client-state/persistence/client-state-principal-storage-key.ts';
import type { MatchmakingCommand } from '../matchmaking/matchmaking-command.ts';
import { activeMatchmakingSearches } from '../matchmaking/matchmaking-pool.ts';
import type { MatchmakingRepository } from '../matchmaking/matchmaking-repository.ts';
import type { MatchmakingService } from '../matchmaking/matchmaking-service.ts';
import { MATCHMAKING_ACCOUNTS_NAMESPACE } from '../matchmaking/matchmaking-storage-codec.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import { readLostRemovalSession, type RemovalSessionReader } from './account-removal-session.ts';
import type { AccountDeparture } from './account-room-departure.ts';

export namespace AccountSearchDeparture {
    export interface Dependencies extends RemovalSessionReader {
        readonly runtime: Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch'>;
        readonly searches: Pick<MatchmakingRepository, 'readCurrent'>;
        readonly mutation: Pick<MatchmakingService['mutate'], 'submit'>;
    }
}

/** Cancels the account's match search in every scope, as the person would; a refused cancel leaves the search. */
export class AccountSearchDeparture {
    private readonly dependencies: AccountSearchDeparture.Dependencies;

    constructor(dependencies: AccountSearchDeparture.Dependencies) {
        this.dependencies = dependencies;
    }

    async leave(departure: AccountDeparture): Promise<Either<AppInboxFailure, true>> {
        for (const command of await this.readCommands(departure)) {
            const result = await this.dependencies.mutation.submit({ command, traceId: departure.traceId });
            const failure = result.left ??
                (result.right?.status === 'refused'
                    ? await readLostRemovalSession(this.dependencies, departure.session)
                    : null);
            if (failure !== null) {
                return Either.ofLeft(failure);
            }
        }
        return Either.ofRight(true);
    }

    private async readCommands({ session }: AccountDeparture): Promise<readonly MatchmakingCommand[]> {
        const [selection] = await this.dependencies.runtime.readRuntimeStateBatch([{
            selectorId: 'search-accounts',
            kind: 'suffix',
            namespace: MATCHMAKING_ACCOUNTS_NAMESPACE,
            keySuffix: `:principal=${encodeURIComponent(session.clientId)}`
        }]);
        const searches = await Promise.all(selection.entries.map(async ({ key }) => {
            const { applicationId, workspaceId, principalId } = decodeClientPrincipalStorageKey(key);
            const scope = { applicationId, workspaceId };
            const nowEpochMs = this.dependencies.nowEpochMs();
            const { pool } = await this.dependencies.searches.readCurrent({ scope, principalId, nowEpochMs });
            const search = activeMatchmakingSearches(pool).find((active) => active.principalId === principalId);
            return search === undefined ? [] : [toCancelCommand(session, scope, search.searchId)];
        }));
        return searches.flat();
    }
}

function toCancelCommand(
    session: AccountDeparture['session'],
    scope: MatchmakingCommand['scope'],
    searchId: string
): MatchmakingCommand {
    return {
        scope,
        principalId: session.clientId,
        sessionId: session.sessionId,
        sessionIssuedAtEpochMs: session.issuedAtEpochMs,
        sessionExpiresAtEpochMs: session.expiresAtEpochMs,
        requestId: computeSha256CanonicalJson({ sessionId: session.sessionId, scope, searchId, action: 'cancel' }),
        request: { action: 'cancel', searchId },
        capturedAtEpochMs: null,
        policy: null,
        serviceId: null
    };
}
