import type { PartyOffer, PartyOffers, PartyOfferSettingsResponse } from '@shared/api/parties/party-offer.ts';
import { decodePartyRef, type PartyRef } from '@shared/api/parties/party.ts';
import { decodeStateScope, type StateScope } from '@shared/api/state-types.ts';

import { assertRuntimeStateReadBatchResult } from '../../runtime-state/read-batch/assert-runtime-state-read-batch-result.ts';
import type { RuntimeStateReadBatchKeySelector } from '../../runtime-state/read-batch/runtime-state-read-batch.ts';
import type { RuntimeStateEntry, RuntimeStateRepositoryLike } from '../../runtime-state/runtime-state-repository.ts';
import { decodePersistedClientPrincipal } from '../client-state/persistence/client-state-persistence-codec.ts';
import { clientStatePrincipalStorageKey } from '../client-state/persistence/client-state-principal-storage-key.ts';
import { CLIENT_STATE_PRINCIPALS_NAMESPACE } from '../client-state/persistence/client-state-runtime-namespaces.ts';
import { FRIENDS_PROFILE_NAMESPACE, friendsProfileKey, type FriendsProfile } from '../friends/friends-profile.ts';
import { decodeFriendsProfileRead } from '../friends/friends-repository.ts';
import { groupStateScopeStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import type { PartyReader } from './party-reader.ts';
import { PARTY_RECORDS_NAMESPACE, partyRecordKey } from './persistence/party-account.ts';
import { decodePartyOfferEntry, PARTY_OFFERS_NAMESPACE } from './persistence/party-offer-record.ts';
import { decodeStoredParty, type PartyRepository } from './persistence/party-repository.ts';

export class PartyOfferReader {
    private readonly runtime: Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch' | 'findEntriesByPrefixPage'>;
    private readonly parties: PartyRepository;
    private readonly config: PartyReader.Config;

    constructor(
        runtime: Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch' | 'findEntriesByPrefixPage'>,
        parties: PartyRepository,
        config: PartyReader.Config
    ) {
        this.runtime = runtime;
        this.parties = parties;
        this.config = config;
    }

    async readSettings(
        scope: StateScope,
        principalId: string
    ): Promise<PartyOfferSettingsResponse> {
        const { account } = await this.parties.readAccount(scope, principalId);
        if (account.partyId === null) {
            return { settings: null };
        }
        const { record, entry, offer } = await this.parties.read({ ...scope, partyId: account.partyId });
        if (!record || !entry || !record.members.some((member) => member.principalId === principalId)) {
            return { settings: null };
        }
        return {
            settings: {
                ref: record.ref,
                rosterRevision: record.rosterRevision,
                expectedPartyRevision: entry.revision,
                published: offer !== null,
                alias: offer?.record.consents.find((consent) => consent.principalId === principalId)?.alias ?? null
            }
        };
    }

    async readOffers(scope: StateScope, principalId: string): Promise<PartyOffers> {
        decodeStateScope(scope);
        const prefix = groupStateScopeStorageKey(scope) + ':party=';
        const rows = await this.runtime.findEntriesByPrefixPage(PARTY_OFFERS_NAMESPACE, prefix, { limit: 24 });
        if (rows.length === 0) {
            return { offers: [] };
        }
        const refs = rows.map((row) => {
            const ref = decodePartyRef({ ...scope, partyId: decodeURIComponent(row.key.slice(prefix.length)) });
            if (partyRecordKey(ref) !== row.key) {
                throw new TypeError('Party offer has a noncanonical storage key');
            }
            return ref;
        });
        // The page identifies candidates only. Read offers, current rosters and both sides of each block together.
        const authorities = await this.readAudience(refs, principalId);
        const viewer = { ...scope, principalId };
        const principal = authorities.get(clientStatePrincipalStorageKey(viewer));
        if (!principal || decodePersistedClientPrincipal(JSON.parse(principal.value), viewer).status !== 'active') {
            return { offers: [] };
        }
        const profile = decodeFriendsProfileRead(principalId, authorities.get(friendsProfileKey(principalId))).profile;
        const maxMembers = Object.hasOwn(this.config.maxMembersByApplication, scope.applicationId)
            ? this.config.maxMembersByApplication[scope.applicationId]!
            : this.config.defaultMaxMembers;
        const offers: PartyOffer[] = [];
        for (const ref of refs) {
            const visible = toVisibleOffer({ ref, authorities, profile, maxMembers });
            if (visible) {
                offers.push(visible);
            }
        }
        return { offers };
    }

    private async readAudience(
        refs: readonly PartyRef[],
        principalId: string
    ): Promise<ReadonlyMap<string, RuntimeStateEntry | undefined>> {
        const parties = refs.map((ref) => selector(PARTY_RECORDS_NAMESPACE, partyRecordKey(ref)));
        const candidates = assertRuntimeStateReadBatchResult(
            parties,
            await this.runtime.readRuntimeStateBatch(parties)
        );
        const ids = new Set([principalId]);
        for (const [index, selection] of candidates.entries()) {
            const party = decodeStoredParty(selection.entries[0], refs[index]).record;
            for (const member of party?.members ?? []) {
                ids.add(member.principalId);
            }
        }
        const selectors = [
            ...parties,
            ...refs.map((ref) => selector(PARTY_OFFERS_NAMESPACE, partyRecordKey(ref), 'offer:')),
            ...[...ids].map((id) => selector(FRIENDS_PROFILE_NAMESPACE, friendsProfileKey(id))),
            selector(CLIENT_STATE_PRINCIPALS_NAMESPACE, clientStatePrincipalStorageKey({ ...refs[0], principalId }))
        ];
        const selections = assertRuntimeStateReadBatchResult(
            selectors,
            await this.runtime.readRuntimeStateBatch(selectors)
        );
        return new Map(selections.map((selection) => [selection.selectorId, selection.entries[0]]));
    }
}

interface VisibleOfferInput {
    readonly ref: PartyRef;
    readonly authorities: ReadonlyMap<string, RuntimeStateEntry | undefined>;
    readonly profile: FriendsProfile;
    readonly maxMembers: number;
}

function toVisibleOffer({ ref, authorities, profile, maxMembers }: VisibleOfferInput): PartyOffer | null {
    const key = partyRecordKey(ref);
    const party = decodeStoredParty(authorities.get(key), ref).record;
    const offer = decodePartyOfferEntry(authorities.get('offer:' + key), party);
    if (!offer || !party) {
        return null;
    }
    for (const { principalId } of party.members) {
        const slot = friendsProfileKey(principalId);
        if (!authorities.has(slot)) {
            return null;
        }
        const member = decodeFriendsProfileRead(principalId, authorities.get(slot)).profile;
        if (
            profile.contacts.some((contact) => contact.principalId === principalId && contact.status === 'blocked') ||
            member.contacts.some((contact) =>
                contact.principalId === profile.principalId && contact.status === 'blocked'
            )
        ) {
            return null;
        }
    }
    return {
        label: 'Party',
        availability: party.members.length < maxMembers ? 'open' : 'full',
        aliases: offer.record.consents.map((consent) => consent.alias).sort()
    };
}

function selector(namespace: string, key: string, prefix = ''): RuntimeStateReadBatchKeySelector {
    return { selectorId: prefix + key, kind: 'key', namespace, key };
}
