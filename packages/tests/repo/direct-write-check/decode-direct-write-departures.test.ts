import { describe, expect, it } from 'vitest';

import { decodeDirectWriteDepartures } from '../../../../scripts/direct-write-check/decode-direct-write-departures.ts';
import {
    createDeparture,
    createDepartureRegistry,
    DEPARTURE_ID,
    DEPARTURE_STORE,
    PINNING_TEST_PATH
} from './direct-write-departure-fixture.ts';

describe('decoding the direct-write departures', () => {
    it('answers each departure an approved store records, and none for a store that records none', () => {
        const registry = createDepartureRegistry(createDeparture());
        const silent = { stores: [{ id: DEPARTURE_STORE, review: { state: 'under-review' }, exceptions: [] }] };

        expect(decodeDirectWriteDepartures(registry).right?.map((departure) => departure.id)).toEqual([DEPARTURE_ID]);
        expect(decodeDirectWriteDepartures(silent).right).toEqual([]);
    });

    it('refuses an entry that names no code, no pinning test, or code outside the analysed source', () => {
        const noCode = createDepartureRegistry(createDeparture({ code: [] }));
        const noTest = createDepartureRegistry(createDeparture({ tests: [] }));
        const testCode = createDepartureRegistry(
            createDeparture({ code: [`${PINNING_TEST_PATH}#parks`, 'packages/shared/alm/example'] })
        );

        expect(decodeDirectWriteDepartures(noCode).left).toEqual([
            `departures ${DEPARTURE_ID}: code must name at least one path#symbol the source declares`
        ]);
        expect(decodeDirectWriteDepartures(noTest).left).toEqual([
            `departures ${DEPARTURE_ID}: tests must name at least one { path, name } test that pins the departure`
        ]);
        expect(decodeDirectWriteDepartures(testCode).left).toEqual([
            `departures ${DEPARTURE_ID}: code ${PINNING_TEST_PATH}#parks must be path#symbol in a .ts file under ` +
            'packages/ or apps/*/src/, outside the test trees',
            `departures ${DEPARTURE_ID}: code packages/shared/alm/example must be path#symbol in a .ts file under ` +
            'packages/ or apps/*/src/, outside the test trees'
        ]);
    });

    it('refuses a missing field and a departure claimed as a precedent', () => {
        const registry = createDepartureRegistry(createDeparture({
            departure: '',
            evidence: [],
            answer: '',
            answeredOn: '29 November',
            endTrigger: 'TBD',
            precedent: 'a precedent for the outbound store'
        }));

        expect(decodeDirectWriteDepartures(registry).left).toEqual([
            `departures ${DEPARTURE_ID}: departure must say what the code does that the rule does not`,
            `departures ${DEPARTURE_ID}: evidence must list where the departure is recorded`,
            `departures ${DEPARTURE_ID}: answer must quote the maintainer's answer`,
            `departures ${DEPARTURE_ID}: answeredOn must be an ISO date (YYYY-MM-DD)`,
            `departures ${DEPARTURE_ID}: endTrigger must say what ends the departure`,
            `departures ${DEPARTURE_ID}: precedent must read "not a precedent"`
        ]);
    });

    it('refuses a departure under a store that is not approved, under another store\'s id, or recorded twice', () => {
        const underReview = { ...createDepartureRegistry(createDeparture()).stores[0], review: { state: 'under-review' } };
        const foreign = createDepartureRegistry(createDeparture({ id: 'alm-other-store/in-call-retries' }));
        const twice = createDepartureRegistry(createDeparture(), createDeparture());

        expect(decodeDirectWriteDepartures({ stores: [underReview] }).left).toEqual([
            `stores ${DEPARTURE_STORE}: only an approved store records departures from the transport admission path`
        ]);
        expect(decodeDirectWriteDepartures(foreign).left).toEqual([
            `departures alm-other-store/in-call-retries: the id must be ${DEPARTURE_STORE}/<departure>`
        ]);
        expect(decodeDirectWriteDepartures(twice).left).toEqual([
            `departures ${DEPARTURE_ID}: the identity is registered 2 times`
        ]);
    });
});
