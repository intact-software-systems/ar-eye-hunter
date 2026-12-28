import { describe, expect, it } from 'vitest';

import { ALM_SEVERE_UNIMPAIRED_RELAYS } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/compute-alm-severe-impairment-timeline.ts';
import type { AlmSevereAppliedChanges } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-applied-changes.ts';

import { toEdgeTrialNetworkEvidence } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/to-edge-trial-network-evidence.ts';
import { toRelayTraffic } from '../../../shared-test/alm-severe-environment/run/alm-severe-relay-traffic-fixture.ts';

const NO_PACKET = 'the datagram relay passed no packet on: no peer connection sent through it';

describe('the network evidence of an edge trial run', () => {
    it('finds no bypass when the peers were silent only since the last change', () => {
        const applied = toChanges([
            { stream: 0, datagram: 0 },
            { stream: 9, datagram: 9 },
            { stream: 3, datagram: 0 }
        ]);

        expect(toEvidence(applied, { stream: 3, datagram: 0 }).bypassIssues).toEqual([]);
    });

    it('finds a bypass when no packet passed the datagram relay in the whole run', () => {
        const applied = toChanges([{ stream: 0, datagram: 0 }, { stream: 9, datagram: 0 }]);

        expect(toEvidence(applied, { stream: 9, datagram: 0 }).bypassIssues).toEqual([NO_PACKET]);
    });

    it('takes what the relays carried since they opened for a condition that changes nothing', () => {
        const evidence = toEvidence([], { stream: 4, datagram: 5 });

        expect(evidence).toMatchObject({ bypassIssues: [], stretches: [{ datagramsOffered: 5, streamBytesReleased: 4 }] });
        expect(toEvidence([], { stream: 4, datagram: 0 }).bypassIssues).toEqual([NO_PACKET]);
    });
});

/** One change for each, with what the relays had carried since the change before it. */
function toChanges(
    carriedBefore: readonly Readonly<{ stream: number; datagram: number; }>[]
): AlmSevereAppliedChanges {
    return carriedBefore.map((carried, index) => ({
        change: { kind: 'resume', offsetMs: index, impairment: ALM_SEVERE_UNIMPAIRED_RELAYS },
        changedAtEpochMs: { stream: index, datagram: index },
        trafficBefore: toRelayTraffic(carried)
    }));
}

function toEvidence(applied: AlmSevereAppliedChanges, lastCarried: Readonly<{ stream: number; datagram: number; }>) {
    return toEdgeTrialNetworkEvidence({ condition: 'mobile-like', applied, lastTraffic: toRelayTraffic(lastCarried) });
}
