import { discoveryAliases, type DiscoveryAlias } from '@shared/api/discovery/discovery-aliases.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireOneOf,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import { decodePartyRef } from '@shared/api/parties/party-request.ts';
import type { PartyRef } from '@shared/api/parties/party.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import type { RuntimeStateEntry } from '../../../runtime-state/runtime-state-repository.ts';
import { partyRecordKey } from './party-account.ts';
import type { PartyRecord } from './party-record.ts';

export const PARTY_OFFERS_NAMESPACE = 'parties:offers';

export interface PartyOfferConsent {
    readonly principalId: string;
    readonly alias: DiscoveryAlias;
}

export interface PartyOfferRecord {
    readonly ref: PartyRef;
    readonly rosterRevision: number;
    readonly consents: readonly PartyOfferConsent[];
}

export interface PartyOfferRead {
    readonly entry: RuntimeStateEntry;
    readonly record: PartyOfferRecord;
}

export function decodePartyOfferEntry(
    entry: RuntimeStateEntry | undefined,
    party: PartyRecord | null
): PartyOfferRead | null {
    if (!entry) {
        return null;
    }
    const value = requireRecord(JSON.parse(entry.value), 'Party offer');
    requireExactKeys(value, ['ref', 'rosterRevision', 'consents'], 'Party offer');
    const ref = decodePartyRef(value.ref);
    requireEpoch(value.rosterRevision, 'Party offer roster revision');
    if (
        party?.status !== 'active' || entry.key !== partyRecordKey(party.ref) || entry.key !== partyRecordKey(ref) ||
        entry.expireAtTimestamp !== NEVER_EXPIRE_AT_TIMESTAMP || value.rosterRevision !== party.rosterRevision ||
        !Array.isArray(value.consents) || value.consents.length > party.members.length
    ) {
        throw new TypeError('Party offer differs from its authoritative roster or slot');
    }
    const consents: PartyOfferConsent[] = [];
    for (const item of value.consents) {
        const consent = requireRecord(item, 'Party offer consent');
        requireExactKeys(consent, ['principalId', 'alias'], 'Party offer consent');
        requireString(consent.principalId, 'Party offer member');
        if (
            !party.members.some((member) => member.principalId === consent.principalId) ||
            consent.principalId <= (consents.at(-1)?.principalId ?? '')
        ) {
            throw new TypeError('Invalid or unordered party offer member');
        }
        consents.push({
            principalId: consent.principalId,
            alias: requireOneOf(consent.alias, discoveryAliases, 'Party offer alias')
        });
    }
    return { entry, record: { ref, rosterRevision: value.rosterRevision, consents } };
}
