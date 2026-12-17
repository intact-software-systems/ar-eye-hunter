import { expect, it } from 'vitest';

import { computeRtcTransactions } from '../../../shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/transactions/compute-rtc-transactions.ts';

const transaction = {
    kind: 'transaction',
    owner: 'snapshot',
    waitedMs: 700,
    heldMs: 300,
    responseMs: 80,
    queryCount: 3,
    statements: [
        { operation: 'begin', queuedMs: 1, sentMs: 2, firstByteMs: 7, completeMs: 8 },
        { operation: 'unknown', queuedMs: 10, sentMs: 20, firstByteMs: 90, completeMs: 92 },
        { operation: 'commit', queuedMs: 280, sentMs: 285, firstByteMs: 290, completeMs: 295 }
    ],
    outcome: 'commit',
    atEpochMs: 2000,
    backendPid: 15
};
const answer = {
    answerer: 'a',
    offerer: 'b',
    answerTiming: {
        generation: 42,
        submittedAtEpochMs: 1500,
        receivedAtEpochMs: null,
        receiptToApplicationMs: null,
        transportMs: null,
        answerer: null,
        offerer: null,
        receiptMinusAnswererTimeoutMs: null,
        receiptMinusAnswererRetirementMs: null,
        applicationMinusAnswererRetirementMs: null
    }
};

it('separates acquisition, hold and summed responses and joins only interior samples on the leased backend', () => {
    const report = computeRtcTransactions({
        pools: [[transaction, { ...transaction, heldMs: -1 }, { ...transaction, owner: 'private SQL' }], []],
        samples: [1700, 1800, 2000].map((atEpochMs) => ({
            atEpochMs,
            sessions: [15, 21].map((pid) => ({ pid, state: 'active', waitType: 'Lock', waitEvent: 'transactionid' }))
        })),
        replicaByAgent: { a: 0, b: 1 },
        negotiations: [answer]
    });
    expect(report.replicas[0]).toMatchObject({
        invalidTransactions: 2,
        owners: [{ owner: 'snapshot', waitedMs: { median: 700 }, heldMs: { median: 300 }, responseMs: { median: 80 }, samples: { Lock: 1 } }]
    });
    expect(JSON.stringify(report)).not.toContain('private SQL');
    expect(report.answers).toMatchObject([{
        generation: 42,
        outcome: 'missing',
        sender: { replica: 0, acquisitionMs: 200, heldMs: 300 },
        recipient: { replica: 1, acquisitionMs: 0, heldMs: 0 }
    }]);
});

it('excludes partial response sums while keeping acquisition and hold measurements for the same owner', () => {
    const report = computeRtcTransactions({
        pools: [[transaction, { ...transaction, atEpochMs: 4000, statements: null, responseMs: 5 }]],
        samples: [],
        replicaByAgent: {},
        negotiations: []
    });
    expect(report.replicas[0].owners[0]).toMatchObject({
        waitedMs: { measured: 2 },
        heldMs: { measured: 2 },
        totalHeldMs: 600,
        phases: { measured: 1, incomplete: 1 },
        responseMs: { measured: 1, median: 80 }
    });
});

it('clips both phases to one second from submission regardless of receipt and preserves unknown placement', () => {
    const report = computeRtcTransactions({
        pools: [[{ ...transaction, atEpochMs: 2900, heldMs: 500 }]],
        samples: [],
        replicaByAgent: { a: 0 },
        negotiations: [
            { ...answer, answerTiming: null },
            { ...answer, answerTiming: { ...answer.answerTiming, receivedAtEpochMs: 1501, receiptToApplicationMs: 0 } }
        ]
    });
    expect(report.answers).toMatchObject([{ outcome: 'applied', sender: { acquisitionMs: 700, heldMs: 100 }, recipient: null }]);
    expect(report.unmeasuredNegotiations).toBe(1);
});

it('retains negotiation identity when generations collide and separates unapplied from late applications', () => {
    const { answers } = computeRtcTransactions({
        pools: [[], []],
        samples: [],
        replicaByAgent: { a: 0, b: 1 },
        negotiations: [
            { ...answer, answerTiming: { ...answer.answerTiming, receivedAtEpochMs: 1550 } },
            {
                ...answer,
                answerer: 'b',
                offerer: 'a',
                answerTiming: {
                    ...answer.answerTiming,
                    receivedAtEpochMs: 1550,
                    receiptToApplicationMs: 30,
                    applicationMinusAnswererRetirementMs: 10
                }
            }
        ]
    });
    expect(answers).toMatchObject([
        { negotiationIndex: 0, outcome: 'unapplied' },
        { negotiationIndex: 1, outcome: 'late' }
    ]);
});

const begin = { operation: 'begin', queuedMs: 1, sentMs: 3, firstByteMs: 8, completeMs: 10 };
const work = { operation: 'work-insert', queuedMs: 5, sentMs: 6, firstByteMs: 12, completeMs: 20 };
const commit = { operation: 'commit', queuedMs: 80, sentMs: 85, firstByteMs: 90, completeMs: 98 };

it('counts overlapping intervals once and distinguishes quiet gaps from dispatch and response', () => {
    const report = computeRtcTransactions({
        pools: [[{ ...transaction, owner: 'al-runtime', heldMs: 100, responseMs: 16, statements: [work, begin, commit] }]],
        samples: [1905, 1918, 1950, 1983].map((atEpochMs) => ({ atEpochMs, sessions: [{ pid: 15, state: 'idle in transaction' }] })),
        replicaByAgent: {},
        negotiations: []
    });
    expect(report.replicas[0].owners[0].phases).toMatchObject({
        measured: 1,
        incomplete: 0,
        leadingMs: 1,
        betweenMs: 60,
        dispatchMs: 7,
        inFlightMs: 30,
        trailingMs: 2,
        operations: { commit: { beforeQueueMs: 60, responseMs: 5 }, 'work-insert': { beforeQueueMs: 0, responseMs: 6 } },
        idleSamples: { inFlight: 2, between: 1, dispatch: 1 }
    });
});

it('excludes unmeasured spans and rejects malformed or incomplete statement lists', () => {
    const bad = [[], [begin, work, { ...commit, completeMs: 301 }], [begin, work, { ...commit, sentMs: 79 }], [begin, work, {
        ...commit,
        operation: 'private SQL'
    }]];
    const report = computeRtcTransactions({
        pools: [[{ ...transaction, statements: null }, ...bad.map((statements) => ({ ...transaction, statements }))]],
        samples: [],
        replicaByAgent: {},
        negotiations: []
    });
    expect(report.replicas[0]).toMatchObject({
        invalidTransactions: 4,
        owners: [{ phases: { measured: 0, incomplete: 1 }, responseMs: { measured: 0, median: null } }]
    });
});
