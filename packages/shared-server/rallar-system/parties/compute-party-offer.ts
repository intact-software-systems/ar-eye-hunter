import type { DiscoveryAlias } from '@shared/api/discovery/discovery-aliases.ts';
import type { PartyOfferIntent } from '@shared/api/parties/party-offer.ts';
import type { PartyRefusal } from '@shared/api/parties/party.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { RuntimeStateGuardedBatchEffect } from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import {
    computeViewInvalidationPublication,
    type ViewInvalidationPublication
} from '../websocket/outbox/compute-view-invalidation-publication.ts';
import type { PartyRosterComputed } from './compute-party-roster.ts';
import type { PartyService } from './party-service.ts';
import { partyRecordKey } from './persistence/party-account.ts';
import { PARTY_OFFERS_NAMESPACE, type PartyOfferRecord } from './persistence/party-offer-record.ts';

export function computePartyOfferDecision(
    read: PartyService.Read,
    intent: PartyOfferIntent
): Either<PartyRefusal, PartyRosterComputed> {
    const { party, command } = read;
    const { principalId } = command;
    const record = party.record;
    if (
        !read.offersEnabled || record?.status !== 'active' ||
        !record.members.some((member) => member.principalId === principalId)
    ) {
        return Either.ofLeft('member-required');
    }
    if (intent.action !== 'set-offer-alias' && principalId !== record.leaderPrincipalId) {
        return Either.ofLeft('leader-required');
    }
    if (
        command.request.expectedRosterRevision !== record.rosterRevision ||
        intent.expectedPartyRevision !== party.entry?.revision ||
        (intent.action === 'publish-offer') !== (party.offer === null)
    ) {
        return Either.ofLeft('party-changed');
    }
    return Either.ofRight({ party: record, rosterChanged: false });
}

interface PartyOfferChange {
    readonly effects: readonly RuntimeStateGuardedBatchEffect[];
    readonly outbox: ViewInvalidationPublication['outbox'];
}

export function computePartyOffer(read: PartyService.Read, computed: PartyRosterComputed): PartyOfferChange {
    const { intent, ref } = read.command.request;
    const current = read.party.offer;
    if (!('expectedPartyRevision' in intent) && (!computed.rosterChanged || current === null)) {
        return { outbox: [], effects: [] };
    }
    const identity = { effectId: 'party-offer', namespace: PARTY_OFFERS_NAMESPACE, key: partyRecordKey(ref) };
    const effect: RuntimeStateGuardedBatchEffect = current === null
        ? {
            ...identity,
            operation: 'insert',
            value: JSON.stringify(
                { ref, rosterRevision: computed.party.rosterRevision, consents: [] } satisfies PartyOfferRecord
            ),
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        }
        : intent.action === 'set-offer-alias'
        ? {
            ...identity,
            operation: 'update',
            expectedRevision: current.entry.revision,
            value: JSON.stringify(toPartyOffer(current.record, read.command.principalId, intent.alias)),
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        }
        : { ...identity, operation: 'delete', expectedRevision: current.entry.revision };

    // A roster change still retires an offer persisted before the feature was disabled.
    if (!read.offersEnabled) {
        return { outbox: [], effects: [effect] };
    }
    const publication = computeViewInvalidationPublication({
        resource: 'party-offers',
        principalIds: null,
        scope: { applicationId: ref.applicationId, workspaceId: ref.workspaceId },
        changeId: computeSha256CanonicalJson({
            ref,
            revision: read.party.entry?.revision ?? 0,
            requestId: read.command.requestId
        }),
        serviceId: read.serviceId,
        traceId: computeSha256CanonicalJson(read.traceId),
        createdAtEpochMs: read.nowEpochMs,
        retentionMs: read.finishedRetentionMs
    });
    return { outbox: publication.outbox, effects: [effect, ...publication.provenance] };
}

function toPartyOffer(
    offer: PartyOfferRecord,
    principalId: string,
    alias: DiscoveryAlias | null
): PartyOfferRecord {
    const consents = offer.consents.filter((consent) => consent.principalId !== principalId);
    if (alias !== null) {
        consents.push({ principalId, alias });
        consents.sort((left, right) => left.principalId < right.principalId ? -1 : 1);
    }
    return { ...offer, consents };
}
