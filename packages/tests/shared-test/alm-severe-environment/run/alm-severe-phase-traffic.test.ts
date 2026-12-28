import { describe, expect, it } from 'vitest';

import {
    toAlmSeverePhaseTraffic,
    validateAlmSevereRunTraffic
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-phase-traffic.ts';

import { toRelayTraffic } from './alm-severe-relay-traffic-fixture.ts';

const QUIET = toRelayTraffic({ stream: 0, datagram: 0 });

describe('the check that a severe-environment run went through the relays', () => {
    it('is met by what they carried in the phases, though the tail was silent', () => {
        const phases = [
            toAlmSeverePhaseTraffic('set-up', [toRelayTraffic({ stream: 5, datagram: 0 })]),
            toAlmSeverePhaseTraffic('bad', [QUIET, toRelayTraffic({ stream: 0, datagram: 3 })]),
            toAlmSeverePhaseTraffic('tail', [QUIET])
        ];

        expect(validateAlmSevereRunTraffic({ phases, atEnd: QUIET, carrier: 'rtc' })).toEqual([]);
    });

    it('is failed by a run of which one relay carried nothing at any time, or whose page ran without the script', () => {
        const phases = [
            toAlmSeverePhaseTraffic('set-up', [toRelayTraffic({ stream: 5, datagram: 0 })]),
            toAlmSeverePhaseTraffic('tail', [toRelayTraffic({ stream: 5, datagram: 0 })])
        ];
        const atEnd = { ...QUIET, firstSeenOwnerLabels: ['first-seen-1'] };

        expect(validateAlmSevereRunTraffic({ phases, atEnd, carrier: 'rtc' })).toEqual([
            expect.stringContaining('the datagram relay passed no packet on'),
            expect.stringContaining('first-seen-1')
        ]);
        expect(validateAlmSevereRunTraffic({ phases, atEnd, carrier: 'ws' })).toEqual([]);
    });
});

describe('what one phase of a severe-environment run carried', () => {
    it('is stated for each link over its stretches, one that opened in a later stretch among them', () => {
        const first = toRelayTraffic({ stream: 5, datagram: 0 });
        const second = toRelayTraffic({ stream: 7, datagram: 3 });
        const later = { ...second.stream.byLinkName, 'later-link': second.stream.total };
        const { offeredByLinkName } = toAlmSeverePhaseTraffic('bad', [
            first,
            { ...second, stream: { ...second.stream, byLinkName: later } }
        ]);

        expect(offeredByLinkName).toEqual({
            stream: { 'one-link': { units: 12, bytes: 12 }, 'later-link': { units: 7, bytes: 7 } },
            datagram: { 'one-link': { units: 3, bytes: 3 } }
        });
    });
});
