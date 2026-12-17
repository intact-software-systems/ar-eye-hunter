import { computeRtcSignalingTrace } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-signaling-trace.ts';
import { computeRetryReplay } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-retry-replay.ts';
import type { RetryReplayReport } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/retry-replay-report.ts';
import { expect, it } from 'vitest';

function hold(startedAtEpochMs: number, releasedAtEpochMs: number) {
    const requestedMs = releasedAtEpochMs - startedAtEpochMs;
    return { startedAtEpochMs, releasedAtEpochMs, requestedMs, heldMs: requestedMs };
}

const near: RetryReplayReport = {
    mode: 'near',
    firstOfferGeneration: 1000,
    firstAnswerGeneration: 3000,
    suppressedAtEpochMs: 4000,
    retryOfferGeneration: 31000,
    retryAnswerGeneration: 3000,
    retryOfferHold: hold(31000, 31000),
    retryAnswerHold: hold(31500, 38000)
};
const fresh: RetryReplayReport = {
    ...near,
    mode: 'fresh',
    retryAnswerGeneration: 34000,
    retryOfferHold: hold(31000, 34000),
    retryAnswerHold: hold(34500, 38000)
};

function exchange(startedAtEpochMs: number, submittedAtEpochMs: number) {
    const answerer = {
        descriptionAtEpochMs: submittedAtEpochMs - 1,
        startedAtEpochMs,
        establishedAtEpochMs: null,
        timedOutAtEpochMs: null,
        removalDisposition: null,
        retiringAtEpochMs: startedAtEpochMs + 30000
    };
    return {
        offerer: 'private-a',
        answerer: 'private-b',
        offer: { messages: [], decisions: [] },
        answer: { messages: [], decisions: [] },
        answerTiming: {
            generation: startedAtEpochMs,
            submittedAtEpochMs,
            answerer,
            offerer: null,
            receivedAtEpochMs: null,
            transportMs: null,
            receiptMinusAnswererTimeoutMs: null,
            receiptMinusAnswererRetirementMs: null,
            applicationMinusAnswererRetirementMs: null,
            receiptToApplicationMs: null
        }
    };
}

function trace(reused = true, freshStart = 34000) {
    const first = {
        negotiationIndex: 0,
        offerGeneration: 1000,
        answerGeneration: 3000,
        previousNegotiationIndex: null,
        answerGenerationChange: null,
        reuseSelected: true,
        remainingAtSubmissionMs: 29500,
        appliedAtEpochMs: null,
        replacementNegotiationIndex: null,
        establishment: 'unconfirmed'
    } as const;
    const retry = {
        ...first,
        negotiationIndex: 1,
        offerGeneration: 31000,
        answerGeneration: reused ? 3000 : freshStart,
        previousNegotiationIndex: 0,
        answerGenerationChange: reused ? 'same' : 'different',
        reuseSelected: reused,
        remainingAtSubmissionMs: reused ? 1600 : 29950
    } as const;
    return {
        ...computeRtcSignalingTrace({ runId: 'run', events: [], timings: [] }),
        endpointGenerations: [first, retry],
        negotiations: [exchange(3000, 3500), reused ? exchange(3000, 31400) : exchange(freshStart, freshStart + 50)]
    };
}

function journals(report: RetryReplayReport) {
    return new Map([['private-a', JSON.stringify(report)]]);
}

const before: RetryReplayReport = { ...near, mode: 'before', retryAnswerHold: hold(31500, 32600) };
const after: RetryReplayReport = { ...near, mode: 'after', retryAnswerHold: hold(31500, 33400) };
const renewed: RetryReplayReport = {
    ...fresh,
    mode: 'renewed',
    retryAnswerGeneration: 33200,
    retryOfferHold: hold(31000, 33150),
    retryAnswerHold: hold(33300, 33400)
};

it('retains before trials when retirement is absent or application crosses the actual retirement', () => {
    const t = trace();
    const [first, retry] = t.endpointGenerations;
    const negotiations = t.negotiations.map((row) => ({
        ...row,
        answerTiming: {
            ...row.answerTiming,
            answerer: { ...row.answerTiming.answerer, retiringAtEpochMs: null }
        }
    }));
    expect(computeRetryReplay({ ...t, negotiations }, journals(before), 'before').samples[0]).toMatchObject({
        verified: true,
        releaseMinusDeadlineMs: -400,
        releaseMinusOriginalRetirementMs: null,
        applicationMinusDeadlineMs: null,
        applicationMinusOriginalRetirementMs: null
    });
    for (const row of t.negotiations) {
        row.answerTiming.answerer.retiringAtEpochMs = 33010;
    }
    const endpointGenerations = [first, { ...retry, appliedAtEpochMs: 33020 }];
    expect(computeRetryReplay({ ...t, endpointGenerations }, journals(before), 'before').samples[0]).toMatchObject({
        verified: true,
        releaseMinusDeadlineMs: -400,
        releaseMinusOriginalRetirementMs: -410,
        applicationMinusDeadlineMs: 20,
        applicationMinusOriginalRetirementMs: 10
    });
});

it('matches after and renewed on answer release despite different answering setups', () => {
    for (const report of [after, renewed]) {
        const t = trace(report === after, 33200);
        expect(computeRetryReplay(t, journals(report), report.mode).samples[0]).toMatchObject({
            verified: true,
            releaseMinusDeadlineMs: 400,
            releaseMinusOriginalRetirementMs: 400,
            applicationMinusDeadlineMs: null
        });
    }
});

it('requires strict ordering with the original retirement, including the renewed offer release', () => {
    for (const [report, at] of [[before, 32600], [after, 33400], [renewed, 33150]] as const) {
        const t = trace(report !== renewed, 33200);
        for (const row of t.negotiations) {
            if (row.answerTiming.generation === 3000) {
                row.answerTiming.answerer.retiringAtEpochMs = at;
            }
        }
        expect(computeRetryReplay(t, journals(report), report.mode).verified).toBe(0);
    }
});

it.each([[33008, 1], [33009, 0], [33010, 0]])(
    'qualifies automatic renewal before offer release only when setup strictly follows retirement at %i',
    (retirement, verified) => {
        const t = trace(false, 33009);
        t.negotiations[0].answerTiming.answerer.retiringAtEpochMs = retirement;
        t.negotiations[1] = exchange(33009, 33200);
        const report = { ...renewed, retryAnswerGeneration: 33009 };
        expect(computeRetryReplay(t, journals(report), 'renewed').verified).toBe(verified);
    }
);

it('excludes renewed controls that retire by their answer release', () => {
    const retired = trace(false, 33200);
    retired.negotiations[1].answerTiming.answerer.retiringAtEpochMs = 33400;
    expect(computeRetryReplay(retired, journals(renewed), 'renewed').verified).toBe(0);
});

it('bounds release error against observed setup start independently of the generation used for scheduling', () => {
    for (const offset of [-101, -100, 100, 101]) {
        const t = trace();
        for (const row of t.negotiations) {
            row.answerTiming.answerer.startedAtEpochMs += offset;
        }
        const sample = computeRetryReplay(t, journals(after), 'after').samples[0];
        expect(sample.releaseMinusDeadlineMs).toBe(400 - offset);
        expect(sample.verified).toBe(Math.abs(offset) <= 100);
    }
});

it('verifies observed physical reuse and fresh controls independently of success or application', () => {
    for (const report of [near, fresh]) {
        const result = computeRetryReplay(trace(report.mode === 'near'), journals(report), report.mode);
        expect(result).toMatchObject({ verified: 1, samples: [{ verified: true, establishment: 'unconfirmed' }] });
        expect(JSON.stringify(result)).not.toContain('private-');
    }
});

it('retains crossover samples and excludes missed or inconsistent holds from verified exposure', () => {
    for (
        const report of [
            { ...near, retryAnswerHold: hold(31500, 34000) },
            { ...near, retryAnswerHold: { ...hold(31500, 38000), heldMs: 1 } },
            { ...near, retryAnswerHold: hold(39000, 39000) }
        ]
    ) {
        expect(computeRetryReplay(trace(), journals(report), 'near')).toMatchObject({ verified: 0, samples: [{ verified: false }] });
    }
    const crossover = { ...near, retryAnswerGeneration: 34000, retryAnswerHold: fresh.retryAnswerHold };
    expect(computeRetryReplay(trace(false), journals(crossover), 'near')).toMatchObject({
        verified: 0,
        samples: [{ answerGenerationChange: 'different', verified: false }]
    });
});

it('separates no trigger, corrupt, partial and ambiguous pair evidence', () => {
    const input = journals(near);
    input.set('other', 'null');
    input.set('partial', JSON.stringify({ ...near, retryAnswerHold: null }));
    input.set('wrong-mode', JSON.stringify(fresh));
    input.set('malformed', '{');
    for (const change of ['ambiguous', 'peer', 'prior']) {
        const t = trace();
        if (change === 'ambiguous') {
            t.endpointGenerations.push(t.endpointGenerations[0]);
        }
        if (change === 'peer') {
            t.negotiations[1].answerer = 'private-other';
        }
        if (change === 'prior') {
            t.endpointGenerations.splice(0, 1);
        }
        expect(computeRetryReplay(t, input, 'near')).toMatchObject({
            journals: 5,
            unselected: 1,
            invalidJournals: 2,
            partial: 1,
            unmatched: 1,
            verified: 0,
            samples: []
        });
    }
});

it('requires the same physical answering lifetime and both bounds of the near window', () => {
    for (const remaining of [-1, 0, 5000, 5001]) {
        const t = trace();
        for (const exchange of t.negotiations) {
            exchange.answerTiming.answerer.retiringAtEpochMs = 31400 + remaining;
        }
        expect(computeRetryReplay(t, journals(near), 'near').verified).toBe(remaining >= 0 && remaining <= 5000 ? 1 : 0);
    }
    const mismatch = trace();
    mismatch.negotiations[1].answerTiming.answerer.startedAtEpochMs++;
    expect(computeRetryReplay(mismatch, journals(near), 'near').verified).toBe(0);
});

it('rejects a fresh control whose original peer had not yet retired and unexpected journal fields', () => {
    const t = trace(false);
    t.negotiations[0].answerTiming.answerer.retiringAtEpochMs = 34000;
    expect(computeRetryReplay(t, journals(fresh), 'fresh').verified).toBe(0);
    const corrupt = { ...near, sessionId: 'private' };
    expect(computeRetryReplay(trace(), journals(corrupt), 'near').invalidJournals).toBe(1);
});

it('reports replacement establishment separately and requires an explicit reuse observation for near exposure', () => {
    const t = trace();
    const [first, retry] = t.endpointGenerations;
    const replacement = { ...retry, negotiationIndex: 2, answerGeneration: 34000, establishment: 'both' as const };
    const original = { ...retry, establishment: 'replaced' as const, replacementNegotiationIndex: 2 };
    const run = (reuseSelected: boolean) =>
        computeRetryReplay(
            {
                ...t,
                negotiations: [...t.negotiations, exchange(34000, 34500)],
                endpointGenerations: [first, { ...original, reuseSelected }, replacement]
            },
            journals(near),
            'near'
        );
    expect(run(false).verified).toBe(0);
    expect(run(true)).toMatchObject({
        verified: 1,
        samples: [{ establishment: 'replaced', replacementNegotiationIndex: 2, replacementEstablishment: 'both' }]
    });
});

it.each(
    [
        [31599, 31600, false],
        [31599, null, false],
        [null, 31600, false],
        [38000, 38000, true],
        [38000, null, true],
        [null, null, true]
    ] as const
)('checks observed receipt %s and application %s against the selected answer release', (receivedAtEpochMs, appliedAtEpochMs, verified) => {
    const t = trace();
    const [first, retry] = t.endpointGenerations;
    const [original, next] = t.negotiations;
    const result = computeRetryReplay(
        {
            ...t,
            endpointGenerations: [first, { ...retry, appliedAtEpochMs }],
            negotiations: [original, { ...next, answerTiming: { ...next.answerTiming, receivedAtEpochMs } }]
        },
        journals(near),
        'near'
    );
    expect(result.samples[0]).toMatchObject({ verified, exposure: verified });
});

it('credits the first later bilateral establishment through unique links even after a failed replacement', () => {
    const t = trace();
    const [first, retry] = t.endpointGenerations;
    const selected = { ...retry, appliedAtEpochMs: 38000, establishment: 'replaced' as const, replacementNegotiationIndex: 2 };
    const failed = { ...retry, negotiationIndex: 2, previousNegotiationIndex: 1, answerGeneration: 35000 };
    const later = { ...failed, negotiationIndex: 3, previousNegotiationIndex: 2, offerGeneration: 61000, establishment: 'both' as const };
    const last = exchange(35000, 61500);
    const answerTiming = {
        ...last.answerTiming,
        answerer: { ...last.answerTiming.answerer, establishedAtEpochMs: 61750 },
        offerer: { ...last.answerTiming.answerer, startedAtEpochMs: 61000, descriptionAtEpochMs: 61550, establishedAtEpochMs: 61749 }
    };
    const negotiations = [...t.negotiations, exchange(35000, 38500), { ...last, answerTiming }];
    function measure(links: typeof later[]) {
        const endpointGenerations = [first, selected, failed, ...links];
        return computeRetryReplay({ ...t, negotiations, endpointGenerations }, journals(near), 'near').samples[0];
    }
    expect(measure([later])).toMatchObject({
        replacementEstablishment: 'unconfirmed',
        laterEstablishmentNegotiationIndex: 3,
        recovery: 'newer-offer-generation',
        retryApplicationToBothMs: 23750
    });
    expect(measure([{ ...later, offerGeneration: 31000 }]).recovery).toBe('same-offer-generation');
    expect(measure([later, later]).laterEstablishmentNegotiationIndex).toBeNull();
    expect(measure([{ ...later, previousNegotiationIndex: 0 }]).laterEstablishmentNegotiationIndex).toBeNull();
});

it('counts a late delivery when the same answering peer survives past its original deadline', () => {
    const t = trace();
    for (const row of t.negotiations) {
        row.answerTiming.answerer.retiringAtEpochMs = 60000;
    }
    expect(computeRetryReplay(t, journals(after), 'after').samples[0]).toMatchObject({
        verified: true,
        releaseMinusDeadlineMs: 400,
        releaseMinusOriginalRetirementMs: -26600
    });
});
