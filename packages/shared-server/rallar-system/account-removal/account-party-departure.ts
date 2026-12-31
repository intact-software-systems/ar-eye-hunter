import { Either } from '@shared/resilience/Either.ts';

import type { RuntimeStateRepositoryLike } from '../../runtime-state/runtime-state-repository.ts';
import { toTerminalAppInboxFailure, type AppInboxFailure } from '../app-inbox/app-inbox-failure.ts';
import type { PersistedAuthSession } from '../auth/persistence/persisted-auth-session.ts';
import { decodeClientPrincipalStorageKey } from '../client-state/persistence/client-state-principal-storage-key.ts';
import type { PartyCommand } from '../parties/party-command.ts';
import type { PartyService } from '../parties/party-service.ts';
import { PARTY_ACCOUNTS_NAMESPACE } from '../parties/persistence/party-account.ts';
import type { PartyRepository } from '../parties/persistence/party-repository.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import type { AccountDeparture } from './account-room-departure.ts';

export namespace AccountPartyDeparture {
    export interface Dependencies {
        readonly runtime: Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch'>;
        readonly parties: Pick<PartyRepository, 'readCurrent'>;
        readonly mutation: Pick<PartyService['mutate'], 'submit'>;
    }
}

/** Leaves the account's party in every scope and declines its open invitations, each as the person would. */
export class AccountPartyDeparture {
    private readonly dependencies: AccountPartyDeparture.Dependencies;

    constructor(dependencies: AccountPartyDeparture.Dependencies) {
        this.dependencies = dependencies;
    }

    async leave(departure: AccountDeparture): Promise<Either<AppInboxFailure, true>> {
        const { session } = departure;
        for (const command of await this.readCommands(departure)) {
            const result = await this.dependencies.mutation.submit({ command, traceId: departure.traceId });
            if (result.left !== undefined) {
                return Either.ofLeft(result.left);
            }
            if (result.right?.status === 'refused' && result.right.code !== 'invitation-unavailable') {
                return Either.ofLeft(toTerminalAppInboxFailure({
                    code: 'account-party-changed',
                    status: 409,
                    message: `The party of ${session.username} changed. Send the removal again.`
                }));
            }
        }
        return Either.ofRight(true);
    }

    private async readCommands({ session, requestId }: AccountDeparture): Promise<readonly PartyCommand[]> {
        const commands: PartyCommand[] = [];
        for (const scope of await this.readScopes(session.clientId)) {
            const { party, invitedParties } = await this.dependencies.parties.readCurrent(scope, session.clientId);
            if (party !== null) {
                commands.push(toPartyCommand(session, requestId, {
                    ref: party.ref,
                    expectedRosterRevision: party.rosterRevision,
                    intent: { action: 'leave' }
                }));
            }
            for (const { ref, invitations } of invitedParties) {
                for (const { invitationId } of invitations.filter((entry) => entry.principalId === session.clientId)) {
                    commands.push(toPartyCommand(session, requestId, {
                        ref,
                        expectedRosterRevision: null,
                        intent: { action: 'decline', invitationId }
                    }));
                }
            }
        }
        return commands;
    }

    private async readScopes(clientId: string) {
        const [selection] = await this.dependencies.runtime.readRuntimeStateBatch([{
            selectorId: 'party-accounts',
            kind: 'suffix',
            namespace: PARTY_ACCOUNTS_NAMESPACE,
            keySuffix: `:principal=${encodeURIComponent(clientId)}`
        }]);
        return selection.entries.map(({ key }) => decodeClientPrincipalStorageKey(key));
    }
}

function toPartyCommand(
    session: PersistedAuthSession,
    requestId: string,
    request: PartyCommand['request']
): PartyCommand {
    return {
        principalId: session.clientId,
        sessionId: session.sessionId,
        sessionIssuedAtEpochMs: session.issuedAtEpochMs,
        sessionExpiresAtEpochMs: session.expiresAtEpochMs,
        requestId: computeSha256CanonicalJson({
            requestId,
            partyId: request.ref.partyId,
            rosterRevision: request.expectedRosterRevision,
            action: request.intent.action
        }),
        request,
        capturedAtEpochMs: null,
        policy: null
    };
}
