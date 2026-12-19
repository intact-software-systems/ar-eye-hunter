import { computeRtcRecovery } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-rtc-recovery.ts';
import { expect, it } from 'vitest';

const window = { shutdownAtEpochMs: 10, spawnAtEpochMs: 20, firstCleanupAtEpochMs: 60 };
const original = {
    createdAtEpochMs: 0,
    openedAtEpochMs: 1,
    closedAtEpochMs: 12,
    code: 1012,
    wasClean: true,
    closeRequestedAtEpochMs: null,
    sent: [3],
    received: [4],
    lastActivityAtEpochMs: 4
};
const replacement = {
    ...original,
    createdAtEpochMs: 30,
    openedAtEpochMs: 32,
    closedAtEpochMs: null,
    code: null,
    wasClean: null,
    sent: [33],
    received: [34],
    lastActivityAtEpochMs: 34
};
const observations = {
    sessions: new Set(['private-session']),
    openingReceipt: true,
    receipts: [{ at: 40, payload: {} }]
};

it('counts each recovered agent once through a failed retry and reports no identities', () => {
    const failed = { ...original, createdAtEpochMs: 13, openedAtEpochMs: null, closedAtEpochMs: 14, code: 1006 };
    const agents = [{ sockets: [original, failed, replacement], observations }, { sockets: [], observations: undefined }];
    const report = computeRtcRecovery({ ...window, agents });
    expect(report).toMatchObject({
        agents: 2,
        closed1012: 1,
        reopened: 1,
        bidirectional: 1,
        oneObservedSession: 1,
        freshReceipts: 1,
        recovered: 1,
        closeToOpenMs: { measured: 1, median: 20 },
        openToReceiptMs: { measured: 1, max: 8 }
    });
    expect(JSON.stringify(report)).not.toContain('private-session');
    expect(computeRtcRecovery({ ...window, agents, spawnAtEpochMs: null })).toBeNull();
    expect(computeRtcRecovery({ ...window, agents, firstCleanupAtEpochMs: 19 })).toBeNull();
});

it('does not assemble a recovery across agents, attempts, replacement sessions or cleanup', () => {
    const sockets = [original, replacement];
    const agents = [
        { sockets, observations: { ...observations, receipts: [{ at: 31, payload: {} }, { at: 60, payload: {} }] } },
        { sockets, observations: { ...observations, sessions: new Set(['a', 'b']) } },
        { sockets, observations: { ...observations, openingReceipt: false } },
        {
            sockets: [original, { ...replacement, closedAtEpochMs: 55 }, { ...replacement, createdAtEpochMs: 56, openedAtEpochMs: 57, received: [60] }],
            observations
        },
        { sockets: [original, { ...replacement, received: [30, 60] }], observations },
        { sockets: [{ ...original, closeRequestedAtEpochMs: 11 }, replacement], observations },
        { sockets: [original, { ...replacement, closeRequestedAtEpochMs: 50 }], observations },
        { sockets: [original, { ...replacement, createdAtEpochMs: 13, openedAtEpochMs: 19 }], observations }
    ];
    expect(computeRtcRecovery({ ...window, agents })).toMatchObject({
        agents: 8,
        closed1012: 7,
        reopened: 5,
        bidirectional: 3,
        recovered: 0
    });
});
