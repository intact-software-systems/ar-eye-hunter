import { expect, it } from 'vitest';

import { computeRtcTransactions } from '../../../shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-transactions.ts';

const transaction = {
    kind: 'transaction',
    owner: 'snapshot',
    waitedMs: 700,
    heldMs: 300,
    responseMs: 80,
    queryCount: 3,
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
