import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import type { RuntimeStateEntry } from '../../runtime-state/runtime-state-repository.ts';
import { decodeClientPrincipalStorageKey } from '../client-state/persistence/client-state-principal-storage-key.ts';
import { decodePartyAccountEntry } from '../parties/persistence/party-repository.ts';

/** What says, in one scope, which party and which search an account is in. */
export interface AccountMembershipRows {
    readonly parties: readonly RuntimeStateEntry[];
    readonly searches: readonly RuntimeStateEntry[];
}

/**
 * A party, a party invitation and a match search each point at such a row, and nobody can read them without it. The
 * row of a finished search has an end; the row of a search that goes on has none.
 */
export function isAccountStillNamed({ parties, searches }: AccountMembershipRows, nowEpochMs: number): boolean {
    return searches.some((search) => search.expireAtTimestamp === NEVER_EXPIRE_AT_TIMESTAMP) ||
        parties.some((party) => {
            const { principalId, ...scope } = decodeClientPrincipalStorageKey(party.key);
            const { account } = decodePartyAccountEntry(party, scope, principalId);
            return account.partyId !== null ||
                account.invitations.some((invitation) => invitation.expiresAtEpochMs > nowEpochMs);
        });
}
