import { describe, expect, it } from 'vitest';

import {
    decodeDirectWriteDepartures,
    DIRECT_WRITE_DOCTRINE_PATH,
    toDirectWriteDepartureTextPaths,
    validateDirectWriteDepartures
} from '../../../../scripts/direct-write-check/validate-direct-write-departures.ts';

const STORE = 'alm-example-store';
const DEPARTURE = `${STORE}/in-call-retries`;
const RETRY_PATH = 'packages/shared/alm/example/retry-al-example-lost-write.ts';
const LANE_PATH = 'packages/shared/alm/example/al-example-store-lane.ts';
const TEST_PATH = 'packages/tests/shared/alm/example/al-example-lost-write.test.ts';
const RULE = 'One delivery makes one attempt, and a conflict returns to queue redelivery.';
const DOCTRINE = `
## Transaction and retry ownership

One delivery makes one attempt, and a conflict returns
to queue redelivery.
`;
const SOURCES: ReadonlyMap<string, string | undefined> = new Map([
    [DIRECT_WRITE_DOCTRINE_PATH, DOCTRINE],
    [RETRY_PATH, 'export async function retryALExampleLostWrite(): Promise<void> {}\n'],
    [
        LANE_PATH,
        `
            export namespace ALExampleStoreLane {
                export const ATTEMPTS = 3;
            }
            export class ALExampleStoreLane {
                async admitData(): Promise<void> {}
                private async admitDataInStore(): Promise<void> {}
            }
        `
    ],
    [TEST_PATH, 'it(\'parks an admission that loses exactly three writes\', async () => {});\n']
]);

describe('direct-write departures', () => {
    it('accepts an entry whose code, pinning test and quoted rule all resolve, and lists each file it reads once', () => {
        const registry = registryWith(createDeparture({
            code: [
                `${RETRY_PATH}#retryALExampleLostWrite`,
                `${LANE_PATH}#ALExampleStoreLane.admitDataInStore`,
                `${LANE_PATH}#ALExampleStoreLane.ATTEMPTS`
            ]
        }));
        const departures = decodeDirectWriteDepartures(registry).right ?? [];

        expect(departures.map((departure) => departure.id)).toEqual([DEPARTURE]);
        expect(toDirectWriteDepartureTextPaths(departures)).toEqual(
            [DIRECT_WRITE_DOCTRINE_PATH, LANE_PATH, RETRY_PATH, TEST_PATH].toSorted()
        );
        expect(validateDirectWriteDepartures(departures, SOURCES)).toEqual([]);
    });

    it('refuses an entry whose code moved: a symbol the file no longer declares, and a file that is gone', () => {
        const registry = registryWith(createDeparture({
            code: [`${RETRY_PATH}#retryALExampleLostWriteAtOnce`, `${LANE_PATH}#ALExampleStoreLane.admitOnce`]
        }));
        const moved = new Map([...SOURCES, [RETRY_PATH, undefined]]);

        expect(checkDepartures(registry, SOURCES)).toEqual([
            `departures ${DEPARTURE}: code ${RETRY_PATH}#retryALExampleLostWriteAtOnce is not declared in ${RETRY_PATH}; ` +
            'the code moved without its entry',
            `departures ${DEPARTURE}: code ${LANE_PATH}#ALExampleStoreLane.admitOnce is not declared in ${LANE_PATH}; ` +
            'the code moved without its entry'
        ]);
        expect(checkDepartures(registry, moved)).toContain(
            `departures ${DEPARTURE}: code ${RETRY_PATH}#retryALExampleLostWriteAtOnce names ${RETRY_PATH}, which cannot be read`
        );
    });

    it('refuses an entry whose pinning test was deleted or renamed', () => {
        const registry = registryWith(createDeparture());
        const deleted = new Map([...SOURCES, [TEST_PATH, undefined]]);
        const renamed = new Map([...SOURCES, [TEST_PATH, 'it(\'parks an admission that loses its writes\', async () => {});\n']]);

        expect(checkDepartures(registry, deleted)).toEqual([`departures ${DEPARTURE} names ${TEST_PATH}, which cannot be read`]);
        expect(checkDepartures(registry, renamed)).toEqual([
            `departures ${DEPARTURE}: ${TEST_PATH} holds no test "parks an admission that loses exactly three writes"`
        ]);
    });

    it('refuses an entry that names no code, no pinning test, or code outside the analysed source', () => {
        const noCode = registryWith(createDeparture({ code: [] }));
        const noTest = registryWith(createDeparture({ tests: [] }));
        const testCode = registryWith(createDeparture({ code: [`${TEST_PATH}#parks`, 'packages/shared/alm/example'] }));

        expect(checkDepartures(noCode, SOURCES)).toEqual([
            `departures ${DEPARTURE}: code must name at least one path#symbol the source declares`
        ]);
        expect(checkDepartures(noTest, SOURCES)).toEqual([
            `departures ${DEPARTURE}: tests must name at least one { path, name } test that pins the departure`
        ]);
        expect(checkDepartures(testCode, SOURCES)).toEqual([
            `departures ${DEPARTURE}: code ${TEST_PATH}#parks must be path#symbol in a .ts file under packages/ or ` +
            'apps/*/src/, outside the test trees',
            `departures ${DEPARTURE}: code packages/shared/alm/example must be path#symbol in a .ts file under packages/ or ` +
            'apps/*/src/, outside the test trees'
        ]);
    });

    it('refuses a missing field and a departure claimed as a precedent, before it reads any source', () => {
        const registry = registryWith(createDeparture({
            departure: '',
            evidence: [],
            answer: '',
            answeredOn: '29 November',
            endTrigger: 'TBD',
            precedent: 'a precedent for the outbound store'
        }));

        expect(checkDepartures(registry, new Map())).toEqual([
            `departures ${DEPARTURE}: departure must say what the code does that the rule does not`,
            `departures ${DEPARTURE}: evidence must list where the departure is recorded`,
            `departures ${DEPARTURE}: answer must quote the maintainer's answer`,
            `departures ${DEPARTURE}: answeredOn must be an ISO date (YYYY-MM-DD)`,
            `departures ${DEPARTURE}: endTrigger must say what ends the departure`,
            `departures ${DEPARTURE}: precedent must read "not a precedent"`
        ]);
    });

    it('refuses a rule the doctrine does not hold word for word', () => {
        const registry = registryWith(createDeparture({ rule: 'A conflict is retried at once, in the same call.' }));

        expect(checkDepartures(registry, SOURCES)).toEqual([
            `departures ${DEPARTURE}: rule must quote, word for word, the rule it departs from in ${DIRECT_WRITE_DOCTRINE_PATH}`
        ]);
    });

    it('refuses a departure under a store that is not approved, under another store\'s id, or recorded twice', () => {
        const underReview = { ...registryWith(createDeparture()).stores[0], review: { state: 'under-review' } };
        const foreign = registryWith(createDeparture({ id: 'alm-other-store/in-call-retries' }));
        const twice = registryWith(createDeparture(), createDeparture());

        expect(checkDepartures({ stores: [underReview] }, SOURCES)).toEqual([
            `stores ${STORE}: only an approved store records departures from the transport admission path`
        ]);
        expect(checkDepartures(foreign, SOURCES)).toEqual([
            `departures alm-other-store/in-call-retries: the id must be ${STORE}/<departure>`
        ]);
        expect(checkDepartures(twice, SOURCES)).toEqual([`departures ${DEPARTURE}: the identity is registered 2 times`]);
    });

    it('reads nothing for a registry whose stores record no departures', () => {
        const registry = { stores: [{ id: STORE, review: { state: 'under-review' }, exceptions: [] }] };
        const departures = decodeDirectWriteDepartures(registry).right ?? [];

        expect(departures).toEqual([]);
        expect(toDirectWriteDepartureTextPaths(departures)).toEqual([]);
        expect(validateDirectWriteDepartures(departures, new Map())).toEqual([]);
    });
});

/** As the check reads the ledger: its shape first, then, only when every entry decodes, the source each entry names. */
function checkDepartures(registry: object, texts: ReadonlyMap<string, string | undefined>): readonly string[] {
    const decoded = decodeDirectWriteDepartures(registry);
    return decoded.left ?? validateDirectWriteDepartures(decoded.right ?? [], texts);
}

function createDeparture(overrides: Readonly<Record<string, string | readonly string[]>> = {}) {
    return {
        id: DEPARTURE,
        rule: RULE,
        departure: 'A lost write is tried again at once, three attempts in one call, then the parked-work row.',
        code: [`${RETRY_PATH}#retryALExampleLostWrite`, `${LANE_PATH}#ALExampleStoreLane.admitDataInStore`],
        evidence: ['Question 4 of the review, and the store README, "Initial data admission conflict".'],
        tests: [{ path: TEST_PATH, name: 'parks an admission that loses exactly three writes' }],
        answer: 'Option 1',
        answeredOn: '2026-11-29',
        endTrigger: 'A lost write is tried a fourth time in one call, or no longer parked after the third.',
        precedent: 'not a precedent',
        ...overrides
    };
}

function registryWith(...departures: readonly object[]) {
    return { stores: [{ id: STORE, review: { state: 'approved' }, exceptions: [], departures }] };
}
