import { describe, expect, it } from 'vitest';

import { computeLostWsConnectionHolderCloses } from '@shared-server/rallar-system/client-state/connection-holder/lost-ws-connection-holder-closes.ts';
import type { WsConnectionHolderLease } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-lease.ts';
import type { WsConnectionHolderRecordEntry } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record.ts';
import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';

const HOLDER_ID = '00000000-0000-4000-8000-0000000000a1';
const LAPSED_AT_EPOCH_MS = 1_700_000_030_000;

const EARLY = connection('session-1', 'generation-1', 1_700_000_001_000);
const SKEWED = connection('session-2', 'generation-2', 1_700_000_031_500);
const RECORDS = [recordEntry(EARLY, 11), recordEntry(SKEWED, 12)];

describe('the closes a lost connection holder could not write', () => {
    it.each(['live', 'lapsing', 'absent'] as const)('are none while the holder lease reads %s', (state) => {
        expect(computeLostWsConnectionHolderCloses({ lease: { holderId: HOLDER_ID, state }, records: RECORDS }))
            .toEqual([]);
    });

    it('are one per record of a lapsed holder, as server-lost, dated at the lapse or at a later generation start', () => {
        const lease: WsConnectionHolderLease = { holderId: HOLDER_ID, state: 'lapsed', lapsedAtEpochMs: LAPSED_AT_EPOCH_MS };

        expect(computeLostWsConnectionHolderCloses({ lease, records: RECORDS })).toEqual([
            { connection: EARLY, generationVersion: 11, disconnectedAtEpochMs: 1_700_000_030_000, reason: 'server-lost' },
            // A process clock skewed ahead stamped this generation's start after the lapse the database clock read.
            { connection: SKEWED, generationVersion: 12, disconnectedAtEpochMs: 1_700_000_031_500, reason: 'server-lost' }
        ]);
    });

    it('are the same for the same lease and records, which they leave as they were', () => {
        const lease: WsConnectionHolderLease = Object.freeze({
            holderId: HOLDER_ID,
            state: 'lapsed',
            lapsedAtEpochMs: LAPSED_AT_EPOCH_MS
        });
        const records = Object.freeze(RECORDS.map((entry) => Object.freeze(entry)));
        const before = structuredClone(records);

        expect(computeLostWsConnectionHolderCloses({ lease, records }))
            .toEqual(computeLostWsConnectionHolderCloses({ lease, records }));
        expect(records).toEqual(before);
    });

    it('refuses a record that names another holder than the lease it is closed under', () => {
        const lease: WsConnectionHolderLease = { holderId: HOLDER_ID, state: 'lapsed', lapsedAtEpochMs: LAPSED_AT_EPOCH_MS };
        const foreign = { ...recordEntry(EARLY, 11), record: { ...recordEntry(EARLY, 11).record, holderId: 'another-holder' } };

        expect(() => computeLostWsConnectionHolderCloses({ lease, records: [foreign] })).toThrow(TypeError);
    });
});

function recordEntry(
    held: ClientAuthorisedWsSessionConnectAppInboxPayload,
    generationVersion: number
): WsConnectionHolderRecordEntry {
    return {
        key: `holder=${HOLDER_ID}:session=${held.authSession.sessionId}:generation=${held.generationId}`,
        revision: 0,
        record: { version: 2, holderId: HOLDER_ID, connection: held, generationVersion, expireAtEpochMs: 1_700_000_090_000 }
    };
}

function connection(
    sessionId: string,
    generationId: string,
    generationStartedAtEpochMs: number
): ClientAuthorisedWsSessionConnectAppInboxPayload {
    return {
        authSession: {
            clientId: 'alice',
            username: 'alice',
            sessionId,
            issuedAtEpochMs: 1_700_000_000_000,
            expiresAtEpochMs: 1_700_000_060_000
        },
        generationId,
        generationStartedAtEpochMs,
        scope: { applicationId: 'app', workspaceId: 'default' },
        principalId: 'alice',
        clientInstanceId: 'alice-browser',
        displayName: 'Alice',
        userAgent: null,
        platform: 'web',
        capabilities: [],
        expiresAtEpochMs: 1_700_000_060_000
    };
}
