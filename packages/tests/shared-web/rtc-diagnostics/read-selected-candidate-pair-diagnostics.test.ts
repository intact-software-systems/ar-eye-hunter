import { describe, expect, it } from 'vitest';

import { readSelectedCandidatePairDiagnostics } from '@shared-web/browser/rtc-diagnostics/read-selected-candidate-pair-diagnostics.ts';

interface StatsRow {
    readonly id: string;
    readonly type: RTCStatsType;
    readonly [field: string]: string | number | boolean;
}

/** Chromium's rows of a connection that left its first pair for a second: both succeeded and both stay nominated. */
const FIRST_PAIR: StatsRow = {
    id: 'CP-first',
    type: 'candidate-pair',
    state: 'succeeded',
    nominated: true,
    localCandidateId: 'local-relay',
    remoteCandidateId: 'remote-host',
    bytesSent: 10,
    bytesReceived: 20
};
const SECOND_PAIR: StatsRow = { ...FIRST_PAIR, id: 'CP-second', localCandidateId: 'local-host', bytesSent: 1_000, bytesReceived: 2_000 };
const CANDIDATES: readonly StatsRow[] = [
    { id: 'local-relay', type: 'local-candidate', candidateType: 'relay' },
    { id: 'local-host', type: 'local-candidate', candidateType: 'host' },
    { id: 'remote-host', type: 'remote-candidate', candidateType: 'host' }
];

function readPair(rows: readonly StatsRow[]) {
    const connection: Partial<RTCPeerConnection> = {
        getStats: async () => new Map([...rows, ...CANDIDATES].map((row) => [row.id, { ...row, timestamp: 1 }]))
    };
    return readSelectedCandidatePairDiagnostics(connection as RTCPeerConnection);
}

describe('the selected candidate pair', () => {
    it('is the one the transport names, though an earlier pair succeeded and was nominated too', async () => {
        const transport: StatsRow = { id: 'T1', type: 'transport', selectedCandidatePairId: 'CP-second' };

        expect(await readPair([FIRST_PAIR, SECOND_PAIR, transport])).toMatchObject({
            id: 'CP-second',
            usesRelay: false,
            local: { candidateType: 'host' },
            bytesSent: 1_000
        });
    });

    it('is the pair\'s own mark where the transport names none', async () => {
        const transport: StatsRow = { id: 'T1', type: 'transport', dtlsState: 'connected' };

        expect(await readPair([transport, { ...FIRST_PAIR, state: 'in-progress', nominated: false }, SECOND_PAIR])).toMatchObject({ id: 'CP-second' });
    });

    it('is none where the transport has selected none and no pair succeeded', async () => {
        const transport: StatsRow = { id: 'T1', type: 'transport', dtlsState: 'new' };

        expect(await readPair([transport, { ...FIRST_PAIR, state: 'in-progress', nominated: false }])).toBeUndefined();
    });
});
