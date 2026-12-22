import { describe, expect, it } from 'vitest';

import { decodeALMObservationSnapshot } from '../../shared-test/rallar-bb-test/conformance/alm/observation/alm-observation-snapshot.ts';
import {
    computeALMObservationRegime,
    toALMObservationRegimeSummary,
    type ALMObservationRegime
} from '../../shared-test/rallar-bb-test/conformance/alm/observation/compute-alm-observation-regime.ts';
import type { RallarBlackBoxTestRecord } from '../../shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import { DECLARED_CELL_ORDER } from './alm-conformance-test-input.ts';

const SENDER_AGENT_ID = 'alm-sender-w0-synthetic';
const OUTBOUND_TOPIC = 'rallar.browser.alm.outbound_diagnostics';

/** One `effect-drain` as the control snapshot records it; a count left out is a drain from before the field. */
function toDrainEvent(topic: string, lapseReleasedCount: number | undefined, atEpochMs = 1_000): RallarBlackBoxTestRecord {
    return {
        kind: 'diagnostic',
        atEpochMs,
        agentId: SENDER_AGENT_ID,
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
    it('sums the releases the outbound drains state and prints them beside the drains read, naming each page and time that released', () => {
        const regime = toRegime([
            toDrainEvent(OUTBOUND_TOPIC, 0),
            toDrainEvent(OUTBOUND_TOPIC, 2, 58_300),
            toDrainEvent(OUTBOUND_TOPIC, 1, 9_000),
            toDrainEvent('rallar.browser.alm.inbound_diagnostics', 7)
        ]);

        expect(regime.lapseReleases).toEqual({
            outcome: 'measured',
            releasedCount: 3,
            drainCount: 3,
            releasingDrains: [
                { agentId: SENDER_AGENT_ID, endedAfterMs: 8_000, releasedCount: 1 },
                { agentId: SENDER_AGENT_ID, endedAfterMs: 57_300, releasedCount: 2 }
            ]
        });
        expect(toALMObservationRegimeSummary(regime)).toContain(` lapseReleases=3 over 3 drains (${SENDER_AGENT_ID} +8.0s, ${SENDER_AGENT_ID} +57.3s) `);
    });

    it('reads a run whose drains state no release as zero, and one with no such drain as unmeasured', () => {
        expect(toALMObservationRegimeSummary(toRegime([toDrainEvent(OUTBOUND_TOPIC, 0)]))).toContain(' lapseReleases=0 over 1 drains ');
        expect(toRegime([toDrainEvent(OUTBOUND_TOPIC, undefined)]).lapseReleases).toEqual({ outcome: 'unmeasured' });
    });
});
