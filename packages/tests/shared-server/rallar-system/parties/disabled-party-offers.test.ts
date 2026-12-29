import { expect, it } from 'vitest';

import { computePartyOffer } from '@shared-server/rallar-system/parties/compute-party-offer.ts';
import { partyRecordKey } from '@shared-server/rallar-system/parties/persistence/party-account.ts';
import type { PartyRecord } from '@shared-server/rallar-system/parties/persistence/party-record.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

it('removes a persisted offer on roster change without a public notice or provenance when offers are disabled', () => {
    const ref = { applicationId: 'game', workspaceId: 'default', partyId: 'party' };
    const record: PartyRecord = {
        ref,
        status: 'active',
        leaderPrincipalId: 'alice',
        rosterRevision: 0,
        createdAtEpochMs: 1,
        members: [{ principalId: 'alice', joinedAtEpochMs: 1 }],
        invitations: []
    };
    const offer = { ref, rosterRevision: 0, consents: [] };
    const entry = { key: partyRecordKey(ref), revision: 2, expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP, updatedTimestamp: '2026-10-01' };
    const change = computePartyOffer({
        offersEnabled: false,
        command: {
            principalId: 'alice',
            sessionId: 'session-a',
            sessionIssuedAtEpochMs: 1,
            sessionExpiresAtEpochMs: 10000,
            requestId: 'leave-party',
            request: { ref, expectedRosterRevision: 0, intent: { action: 'leave' } },
            capturedAtEpochMs: 10,
            policy: { maxMembers: 2, maxInvitations: 10, invitationLifetimeMs: 60000 }
        },
        party: {
            ref,
            record,
            accounts: [],
            observedAtEpochMs: 10,
            entry: { ...entry, value: JSON.stringify(record) },
            offer: { record: offer, entry: { ...entry, value: JSON.stringify(offer) } }
        },
        serviceId: 'party-test',
        traceId: 'leave',
        finishedRetentionMs: 60000,
        nowEpochMs: 10,
        matchmaking: null,
        session: null,
        profiles: [],
        friendship: null,
        presence: []
    }, {
        rosterChanged: true,
        party: { ...record, status: 'closed', leaderPrincipalId: null, rosterRevision: 1, members: [] }
    });
    expect(change.outbox).toEqual([]);
    expect(change.effects).toEqual([expect.objectContaining({ operation: 'delete', namespace: 'parties:offers', key: entry.key, expectedRevision: 2 })]);
});
