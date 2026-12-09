import { describe, expect, it } from 'vitest';

import {
    decodeDirectWriteDepartures,
    DIRECT_WRITE_DOCTRINE_PATH
} from '../../../../scripts/direct-write-check/decode-direct-write-departures.ts';
import {
    toDirectWriteDepartureTextPaths,
    validateDirectWriteDepartures
} from '../../../../scripts/direct-write-check/validate-direct-write-departures.ts';
import {
    createDeparture,
    createDepartureRegistry,
    DEPARTURE_ID,
    DEPARTURE_SOURCES,
    LANE_PATH,
    PINNING_TEST_NAME,
    PINNING_TEST_PATH,
    RETRY_PATH
} from './direct-write-departure-fixture.ts';

describe('direct-write departures held to the source', () => {
    it('accepts an entry whose code, pinning test and quoted rule all resolve, and lists each file it reads once', () => {
        const departures = toDepartures(createDeparture({
            code: [
                `${RETRY_PATH}#retryALExampleLostWrite`,
                `${LANE_PATH}#ALExampleStoreLane.admitDataInStore`,
                `${LANE_PATH}#ALExampleStoreLane.ATTEMPTS`
            ]
        }));

        expect(toDirectWriteDepartureTextPaths(departures)).toEqual(
            [DIRECT_WRITE_DOCTRINE_PATH, LANE_PATH, RETRY_PATH, PINNING_TEST_PATH].toSorted()
        );
        expect(validateDirectWriteDepartures(departures, DEPARTURE_SOURCES)).toEqual([]);
    });

    it('refuses an entry whose code moved: a symbol the file no longer declares, and a file that is gone', () => {
        const departures = toDepartures(createDeparture({
            code: [`${RETRY_PATH}#retryALExampleLostWriteAtOnce`, `${LANE_PATH}#ALExampleStoreLane.admitOnce`]
        }));
        const moved = new Map([...DEPARTURE_SOURCES, [RETRY_PATH, undefined]]);

        expect(validateDirectWriteDepartures(departures, DEPARTURE_SOURCES)).toEqual([
            `departures ${DEPARTURE_ID}: code ${RETRY_PATH}#retryALExampleLostWriteAtOnce is not declared in ${RETRY_PATH}; ` +
            'the code moved without its entry',
            `departures ${DEPARTURE_ID}: code ${LANE_PATH}#ALExampleStoreLane.admitOnce is not declared in ${LANE_PATH}; ` +
            'the code moved without its entry'
        ]);
        expect(validateDirectWriteDepartures(departures, moved)).toContain(
            `departures ${DEPARTURE_ID}: code ${RETRY_PATH}#retryALExampleLostWriteAtOnce names ${RETRY_PATH}, ` +
                'which cannot be read'
        );
    });

    it('refuses an entry whose pinning test was deleted or renamed', () => {
        const departures = toDepartures(createDeparture());
        const deleted = new Map([...DEPARTURE_SOURCES, [PINNING_TEST_PATH, undefined]]);
        const renamed = new Map([
            ...DEPARTURE_SOURCES,
            [PINNING_TEST_PATH, 'it(\'parks an admission that loses its writes\', async () => {});\n']
        ]);

        expect(validateDirectWriteDepartures(departures, deleted)).toEqual([
            `departures ${DEPARTURE_ID} names ${PINNING_TEST_PATH}, which cannot be read`
        ]);
        expect(validateDirectWriteDepartures(departures, renamed)).toEqual([
            `departures ${DEPARTURE_ID}: ${PINNING_TEST_PATH} holds no test "${PINNING_TEST_NAME}"`
        ]);
    });

    it('refuses a rule the doctrine does not hold word for word', () => {
        const departures = toDepartures(createDeparture({ rule: 'A conflict is retried at once, in the same call.' }));

        expect(validateDirectWriteDepartures(departures, DEPARTURE_SOURCES)).toEqual([
            `departures ${DEPARTURE_ID}: rule must quote, word for word, the rule it departs from in ` +
            DIRECT_WRITE_DOCTRINE_PATH
        ]);
    });

    it('reports a doctrine it cannot read once, as unreadable, rather than every rule as misquoted', () => {
        const departures = toDepartures(createDeparture());
        const unreadable = new Map([...DEPARTURE_SOURCES, [DIRECT_WRITE_DOCTRINE_PATH, undefined]]);

        expect(validateDirectWriteDepartures(departures, unreadable)).toEqual([
            `departures: ${DIRECT_WRITE_DOCTRINE_PATH}, whose rules they quote, cannot be read`
        ]);
    });

    it('reads nothing when no store records a departure', () => {
        expect(toDirectWriteDepartureTextPaths([])).toEqual([]);
        expect(validateDirectWriteDepartures([], new Map())).toEqual([]);
    });
});

function toDepartures(departure: object) {
    return decodeDirectWriteDepartures(createDepartureRegistry(departure)).right ?? [];
}
