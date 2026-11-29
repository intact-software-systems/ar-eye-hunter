import { describe, expect, it } from 'vitest';

import {
    toDirectWriteExceptionTestPaths,
    validateDirectWriteExceptionTests
} from '../../../../scripts/direct-write-check/validate-direct-write-exception-tests.mjs';

const EXCEPTION = 'alm-example-store/owner-row';
const STORE_TEST = 'packages/tests/shared/alm/example/al-example-store.test.ts';
const CONTRACT = 'packages/tests/shared/alm/example/al-example-store-contract.ts';
const SERVER_TEST = 'apps/example-server-v1/test/al-example-store.test.ts';

describe('direct-write exception tests', () => {
    it('lists each file a met condition names once, and accepts each kind of test the conditions name', () => {
        const registry = registryWith([
            { path: STORE_TEST, name: 'keeps the first owner row' },
            { path: STORE_TEST, name: 'checks current %s before admitting retained work' },
            { path: CONTRACT, name: 'the owner\'s word replaces a row that arrived ahead' },
            { path: SERVER_TEST, name: 'answers a same-owner race as a repeat' }
        ]);
        const texts = new Map([
            [
                STORE_TEST,
                `
                describe('owner rows', () => {
                    it('keeps the first owner row', async () => {});
                    it.each(['authority', 'deadline'] as const)(
                        'checks current %s before admitting retained work',
                        async (boundary) => { void boundary; }
                    );
                });
            `
            ],
            [
                CONTRACT,
                `
                export function describeContract(label: string): void {
                    describe(label, () => {
                        it('the owner\\'s word replaces a row that arrived ahead', async () => {});
                    });
                }
            `
            ],
            [
                SERVER_TEST,
                `
                describe.skipIf(process.env.DATABASE_URL === undefined)('PostgreSQL', () => {
                    test(\`answers a same-owner race as a repeat\`, async () => {});
                });
            `
            ]
        ]);

        expect(toDirectWriteExceptionTestPaths(registry)).toEqual([CONTRACT, STORE_TEST, SERVER_TEST].toSorted());
        expect(validateDirectWriteExceptionTests(registry, texts)).toEqual([]);
    });

    it('refuses a test outside the test trees, a file that cannot be read, and a title no test holds', () => {
        const registry = registryWith([
            { path: 'packages/shared/alm/example/al-example-store.ts', name: 'keeps the first owner row' },
            { path: 'packages/tests/shared/alm/example/al-example-gone.test.ts', name: 'keeps the first owner row' },
            { path: STORE_TEST, name: 'keeps the first owner row' }
        ]);
        const texts = new Map([
            ['packages/tests/shared/alm/example/al-example-gone.test.ts', undefined],
            [
                STORE_TEST,
                `
                it('keeps the last owner row', async () => {});
                const title = 'keeps the first owner row';
                it(title, async () => {});
            `
            ]
        ]);

        expect(validateDirectWriteExceptionTests(registry, texts)).toEqual([
            `exceptions ${EXCEPTION}: condition C1 names packages/shared/alm/example/al-example-store.ts, ` +
            'which is not under packages/tests/ or apps/*/test/',
            `exceptions ${EXCEPTION}: condition C1 names packages/tests/shared/alm/example/al-example-gone.test.ts, ` +
            'which cannot be read',
            `exceptions ${EXCEPTION}: condition C1: ${STORE_TEST} holds no test "keeps the first owner row"`
        ]);
    });

    it('refuses a test that is skipped, left to do or run alone, or that sits in a skipped describe', () => {
        const names = ['keeps the first owner row', 'counts a repeat once', 'ends once', 'reads the head', 'reads %s'];
        const registry = registryWith(names.map((name) => ({ path: STORE_TEST, name })));
        const texts = new Map([[
            STORE_TEST,
            `
                it.skip('keeps the first owner row', async () => {});
                it.todo('counts a repeat once');
                test.only('ends once', async () => {});
                describe.skip('heads', () => {
                    it('reads the head', async () => {});
                });
                it.skip.each(['a', 'b'])('reads %s', async () => {});
            `
        ]]);

        expect(validateDirectWriteExceptionTests(registry, texts)).toEqual([
            `exceptions ${EXCEPTION}: condition C1: the test "keeps the first owner row" in ${STORE_TEST} is marked skip`,
            `exceptions ${EXCEPTION}: condition C1: the test "counts a repeat once" in ${STORE_TEST} is marked todo`,
            `exceptions ${EXCEPTION}: condition C1: the test "ends once" in ${STORE_TEST} is marked only`,
            `exceptions ${EXCEPTION}: condition C1: the test "reads the head" in ${STORE_TEST} is marked skip`,
            `exceptions ${EXCEPTION}: condition C1: the test "reads %s" in ${STORE_TEST} is marked skip`
        ]);
    });

    it('refuses a test expected to fail or run only on a condition, though a describe may gate on its environment', () => {
        const names = ['fails on a stale head', 'reads the head when asked', 'reads the tail when asked', 'counts in PostgreSQL'];
        const registry = registryWith(names.map((name) => ({ path: STORE_TEST, name })));
        const texts = new Map([[
            STORE_TEST,
            `
                it.fails('fails on a stale head', async () => {});
                it.skipIf(process.env.CI === '1')('reads the head when asked', async () => {});
                test.runIf(process.env.CI !== '1')('reads the tail when asked', async () => {});
                describe.skipIf(process.env.DATABASE_URL === undefined)('PostgreSQL', () => {
                    it('counts in PostgreSQL', async () => {});
                });
            `
        ]]);

        expect(validateDirectWriteExceptionTests(registry, texts)).toEqual([
            `exceptions ${EXCEPTION}: condition C1: the test "fails on a stale head" in ${STORE_TEST} is marked fails`,
            `exceptions ${EXCEPTION}: condition C1: the test "reads the head when asked" in ${STORE_TEST} is marked skipIf`,
            `exceptions ${EXCEPTION}: condition C1: the test "reads the tail when asked" in ${STORE_TEST} is marked runIf`
        ]);
    });

    it('reads no test of an open condition', () => {
        const registry = registryWith([], [{ path: STORE_TEST, name: 'counts a lost write' }]);

        expect(toDirectWriteExceptionTestPaths(registry)).toEqual([]);
        expect(validateDirectWriteExceptionTests(registry, new Map())).toEqual([]);
    });
});

interface NamedTest {
    readonly path: string;
    readonly name: string;
}

function registryWith(metTests: readonly NamedTest[], openTests: readonly NamedTest[] = []) {
    return {
        stores: [{
            id: 'alm-example-store',
            exceptions: [{
                id: EXCEPTION,
                conditions: [
                    ...(metTests.length === 0 ? [] : [{ id: 'C1', state: 'met', tests: metTests }]),
                    { id: 'C2', state: 'open', tests: openTests, meetsIn: 'Slice one after this pull request.' }
                ]
            }]
        }]
    };
}
