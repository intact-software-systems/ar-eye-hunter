import { describe, expect, it } from 'vitest';

import { decodeALMObservationSnapshot } from '../../shared-test/rallar-bb-test/conformance/alm/observation/alm-observation-snapshot.ts';
import {
    computeALMObservationRegime,
    toALMObservationRegimeSummary,
    type ALMObservationRegime
} from '../../shared-test/rallar-bb-test/conformance/alm/observation/compute-alm-observation-regime.ts';
import type { RallarBlackBoxTestRecord } from '../../shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import { DECLARED_CELL_ORDER } from './alm-conformance-test-input.ts';

const OUTBOUND_TOPIC = 'rallar.browser.alm.outbound_diagnostics';

/** One `effect-drain` as the control snapshot records it; a count left out is a drain from before the field. */
function toDrainEvent(topic: string, lapseReleasedCount: number | undefined): RallarBlackBoxTestRecord {
    return {
        kind: 'diagnostic',
        atEpochMs: 1_000,
        agentId: 'alm-sender-w0-synthetic',
        payload: {
            kind: 'diagnostic',
            topic,
            payload: { data: { kind: 'effect-drain', lane: 'durable', ...(lapseReleasedCount === undefined ? {} : { lapseReleasedCount }) } }
        }
    };
}

function toRegime(events: readonly RallarBlackBoxTestRecord[]): ALMObservationRegime {
    return decodeALMObservationSnapshot({ runId: 'alm-lapse-releases', results: [], events }).fold(
        (issues) => {
            throw new Error(`synthetic snapshot did not decode: ${issues.join('; ')}`);
        },
        (snapshot) => computeALMObservationRegime({ snapshot, carrier: 'rtc', scope: 'full', cellOutcome: 'failed', cellOrder: DECLARED_CELL_ORDER })
    );
}

describe('the ALM observation lapse releases', () => {
    it('sums the releases the outbound drains state and prints them beside the drains read', () => {
        const regime = toRegime([
            toDrainEvent(OUTBOUND_TOPIC, 0),
            toDrainEvent(OUTBOUND_TOPIC, 2),
            toDrainEvent(OUTBOUND_TOPIC, 1),
            toDrainEvent('rallar.browser.alm.inbound_diagnostics', 7)
        ]);

        expect(regime.lapseReleases).toEqual({ outcome: 'measured', releasedCount: 3, drainCount: 3 });
        expect(toALMObservationRegimeSummary(regime)).toContain(' lapseReleases=3 over 3 drains ');
    });

    it('reads a run whose drains state no release as zero, and one with no such drain as unmeasured', () => {
        expect(toALMObservationRegimeSummary(toRegime([toDrainEvent(OUTBOUND_TOPIC, 0)]))).toContain(' lapseReleases=0 over 1 drains ');
        expect(toRegime([toDrainEvent(OUTBOUND_TOPIC, undefined)]).lapseReleases).toEqual({ outcome: 'unmeasured' });
    });
});
