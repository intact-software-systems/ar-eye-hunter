import { DIRECT_WRITE_DOCTRINE_PATH } from '../../../../scripts/direct-write-check/decode-direct-write-departures.ts';

export const DEPARTURE_STORE = 'alm-example-store';
export const DEPARTURE_ID = `${DEPARTURE_STORE}/in-call-retries`;
export const RETRY_PATH = 'packages/shared/alm/example/retry-al-example-lost-write.ts';
export const LANE_PATH = 'packages/shared/alm/example/al-example-store-lane.ts';
export const PINNING_TEST_PATH = 'packages/tests/shared/alm/example/al-example-lost-write.test.ts';
export const PINNING_TEST_NAME = 'parks an admission that loses exactly three writes';

/** The doctrine, the code and the pinning test a departure built by `createDeparture` names; the rule wraps a line. */
export const DEPARTURE_SOURCES: ReadonlyMap<string, string | undefined> = new Map([
    [
        DIRECT_WRITE_DOCTRINE_PATH,
        '## Transaction and retry ownership\n\nOne delivery makes one attempt, and a conflict returns\nto queue redelivery.\n'
    ],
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
    [PINNING_TEST_PATH, `it('${PINNING_TEST_NAME}', async () => {});\n`]
]);

export function createDeparture(overrides: Readonly<Record<string, string | readonly string[]>> = {}) {
    return {
        id: DEPARTURE_ID,
        rule: 'One delivery makes one attempt, and a conflict returns to queue redelivery.',
        departure: 'A lost write is tried again at once, three attempts in one call, then the parked-work row.',
        code: [`${RETRY_PATH}#retryALExampleLostWrite`, `${LANE_PATH}#ALExampleStoreLane.admitDataInStore`],
        evidence: ['Question 4 of the review, and the store README, "Initial data admission conflict".'],
        tests: [{ path: PINNING_TEST_PATH, name: PINNING_TEST_NAME }],
        answer: 'Option 1',
        answeredOn: '2026-11-29',
        endTrigger: 'A lost write is tried a fourth time in one call, or no longer parked after the third.',
        precedent: 'not a precedent',
        ...overrides
    };
}

/** A registry block whose one store is approved and records `departures`. */
export function createDepartureRegistry(...departures: readonly object[]) {
    return { stores: [{ id: DEPARTURE_STORE, review: { state: 'approved' }, exceptions: [], departures }] };
}
