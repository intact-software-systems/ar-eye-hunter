import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

import { AL_ADMISSION_SCHEMA_ID } from '../../../packages/shared/alm/open-indexed-db-admission-database.ts';

type Fixture = typeof import('./browser-al-schema-reclaim-two-tabs-fixture.ts');
type FixtureCall = {
    [Name in keyof Fixture]: Fixture[Name] extends (...args: infer _Args) => unknown ? Name : never;
}[keyof Fixture];

const FIXTURE_URL = `/@fs${
    path.resolve('tests/playwright/rallar-black-box/browser-al-schema-reclaim-two-tabs-fixture.ts')
}`;
const OLD_BUILD_SCHEMA_ID = 'rallar-alm-old-build';
/** Long enough that the second page's opens are made while the first page's write is still in flight. */
const CLOSING_WRITE_BUSY_MS = 3_000;

/** Calls a fixture export in the page's own document, so each page keeps its own opener module state. */
async function callFixture<Name extends FixtureCall>(
    page: Page,
    name: Name,
    ...args: Parameters<Fixture[Name]>
): Promise<Awaited<ReturnType<Fixture[Name]>>> {
    return await page.evaluate(
        async ({ moduleUrl, call, callArgs }) => {
            const fixture = await import(moduleUrl);
            return await fixture[call](...callArgs);
        },
        { moduleUrl: FIXTURE_URL, call: name, callArgs: args }
    );
}

/**
 * Two documents of one origin: they share its databases and nothing of each other's module state. Each imports the
 * fixture first, so a later call's timing is the opener's and not the dev server's first transform.
 */
async function openTwoPages(page: Page): Promise<readonly [Page, Page]> {
    const second = await page.context().newPage();
    await Promise.all([page.goto('/'), second.goto('/')]);
    await Promise.all([page, second].map((each) =>
        each.evaluate(async (moduleUrl) => {
            await import(moduleUrl);
        }, FIXTURE_URL)
    ));
    return [page, second];
}

function toSchemaMismatchReset(
    dbName: string,
    foundSchemaId: string | null,
    deletedRecords: number
): Record<string, unknown> {
    return {
        ok: true,
        opening: 'reset:schema-mismatch',
        version: 2,
        resets: [{ dbName, schemaId: AL_ADMISSION_SCHEMA_ID, reason: 'schema-mismatch', foundSchemaId, deletedRecords }]
    };
}

test.describe('ALM schema reclaim across two pages of one origin', () => {
    test('a second page reclaims a database the first page holds open under the old schema', async ({ page }) => {
        const [oldBuild, currentBuild] = await openTwoPages(page);
        const dbName = `playwright-alm-reclaim-${crypto.randomUUID()}`;
        expect(await callFixture(oldBuild, 'openOldBuildAdmissionDatabase', dbName, { admission: 3, work: 2 }))
            .toMatchObject({ ok: true, opening: 'created', version: 1 });

        const reclaimed = await callFixture(currentBuild, 'openCurrentBuildAdmissionDatabase', dbName);

        expect(reclaimed).toMatchObject(toSchemaMismatchReset(dbName, OLD_BUILD_SCHEMA_ID, 6));
        const held = await callFixture(oldBuild, 'readHeldDatabase', dbName);
        expect(held.closed).toBe(true);
        expect(held.versionchangeAt).toHaveLength(1);
        expect(await callFixture(oldBuild, 'openOldBuildAdmissionDatabase', dbName, { admission: 0, work: 0 }))
            .toMatchObject({ ok: false, errorName: 'ALStorageSchemaMismatchError', resets: [] });
        expect(await callFixture(oldBuild, 'readDatabase', dbName)).toEqual({
            version: 2,
            storeNames: ['alm-work', 'entries'],
            records: 1,
            schemaId: AL_ADMISSION_SCHEMA_ID
        });
    });

    test('the only page reclaims a database another page of the old build wrote and closed', async ({ page }) => {
        const [oldBuild, currentBuild] = await openTwoPages(page);
        const dbName = `playwright-alm-reclaim-${crypto.randomUUID()}`;
        await callFixture(oldBuild, 'openOldBuildAdmissionDatabase', dbName, { admission: 2, work: 1 });
        await oldBuild.close();

        expect(await callFixture(currentBuild, 'openCurrentBuildAdmissionDatabase', dbName))
            .toMatchObject(toSchemaMismatchReset(dbName, OLD_BUILD_SCHEMA_ID, 4));
    });

    test('a connection that stays open blocks the reclaim, which the next open makes', async ({ page }) => {
        const [oldBuild, currentBuild] = await openTwoPages(page);
        const dbName = `playwright-alm-reclaim-${crypto.randomUUID()}`;
        await callFixture(oldBuild, 'openLegacyDatabaseThatStaysOpen', dbName, 4);

        const refused = await callFixture(currentBuild, 'openCurrentBuildAdmissionDatabase', dbName);

        expect(refused).toMatchObject({
            ok: false,
            errorName: 'ALStorageUnavailableError',
            cause: 'open-failed',
            resets: []
        });
        expect(refused.ok === false && refused.message).toContain('is blocked by a connection that stays open');
        expect(await callFixture(oldBuild, 'readHeldDatabase', dbName)).toEqual({
            version: 1,
            storeNames: ['legacy-admission'],
            records: 4,
            schemaId: null,
            closed: false,
            versionchangeAt: [expect.any(Number)]
        });
        await callFixture(oldBuild, 'closeHeldDatabase', dbName);
        expect(await callFixture(currentBuild, 'openCurrentBuildAdmissionDatabase', dbName))
            .toMatchObject(toSchemaMismatchReset(dbName, null, 4));
    });

    // The three cases below assert Chromium's answers. WebKit also reports `blocked` for a connection that is closing
    // with a transaction in flight; Firefox does not, and runs the upgrade once that transaction ends.
    test('a version bump is blocked by a connection closing with a write in flight', async ({ page }) => {
        const [closing, bumping] = await openTwoPages(page);
        const dbName = `playwright-alm-closing-raw-${crypto.randomUUID()}`;
        await callFixture(closing, 'openRawDatabase', dbName);

        await callFixture(closing, 'startClosingWithWriteInFlight', dbName, 'admission', CLOSING_WRITE_BUSY_MS);
        const bump = await callFixture(bumping, 'openRawVersionBump', dbName, 2);
        const write = await callFixture(closing, 'readClosingWrite', dbName);

        expect(bump.requestedAt).toBeLessThan(write.completedAt);
        expect(bump.blockedAt).not.toBeNull();
        expect(bump.blockedAt).toBeLessThan(write.completedAt);
        expect(bump.oldVersion).toBe(1);
        expect(bump.upgradeneededAt).toBeGreaterThanOrEqual(write.completedAt);
    });

    test('the reclaim is refused while a closing connection finishes a work-store write', async ({ page }) => {
        const [oldBuild, currentBuild] = await openTwoPages(page);
        const dbName = `playwright-alm-closing-work-${crypto.randomUUID()}`;
        await callFixture(oldBuild, 'openOldBuildAdmissionDatabase', dbName, { admission: 2, work: 0 });

        await callFixture(oldBuild, 'startClosingWithWriteInFlight', dbName, 'work', CLOSING_WRITE_BUSY_MS);
        const refused = await callFixture(currentBuild, 'openCurrentBuildAdmissionDatabase', dbName);
        const write = await callFixture(oldBuild, 'readClosingWrite', dbName);

        expect(refused).toMatchObject({
            ok: false,
            errorName: 'ALStorageUnavailableError',
            cause: 'open-failed',
            resets: []
        });
        expect(refused.startedAt).toBeLessThan(write.completedAt);
        expect(refused.answeredAt).toBeLessThan(write.completedAt);
        expect(await callFixture(currentBuild, 'openCurrentBuildAdmissionDatabase', dbName))
            .toMatchObject(toSchemaMismatchReset(dbName, OLD_BUILD_SCHEMA_ID, 1 + 2 + write.committedPuts));
    });

    test('the reclaim waits behind a closing connection that writes the admission store', async ({ page }) => {
        const [oldBuild, currentBuild] = await openTwoPages(page);
        const dbName = `playwright-alm-closing-admission-${crypto.randomUUID()}`;
        await callFixture(oldBuild, 'openOldBuildAdmissionDatabase', dbName, { admission: 2, work: 0 });

        await callFixture(oldBuild, 'startClosingWithWriteInFlight', dbName, 'admission', CLOSING_WRITE_BUSY_MS);
        const reclaimed = await callFixture(currentBuild, 'openCurrentBuildAdmissionDatabase', dbName);
        const write = await callFixture(oldBuild, 'readClosingWrite', dbName);

        expect(reclaimed).toMatchObject(
            toSchemaMismatchReset(dbName, OLD_BUILD_SCHEMA_ID, 1 + 2 + write.committedPuts)
        );
        expect(reclaimed.startedAt).toBeLessThan(write.completedAt);
        expect(reclaimed.answeredAt).toBeGreaterThanOrEqual(write.completedAt);
    });
});
