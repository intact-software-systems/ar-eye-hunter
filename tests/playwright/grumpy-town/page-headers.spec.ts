import { expect, test } from '@playwright/test';

import { expectPageHeaders, failOnPagePolicyRefusal } from '../page-headers/page-policy.ts';
import { joinGuestTown, openGuestTown, startGuestRound } from './guest-town.ts';

test('the page headers refuse nothing in practice or a round with a friend', async ({ browser }) => {
    test.setTimeout(120_000);
    const director = await browser.newPage();
    const friend = await browser.newPage();
    failOnPagePolicyRefusal(director);
    failOnPagePolicyRefusal(friend);

    await expectPageHeaders(await director.goto('/'));
    await director.getByRole('button', { name: 'Dash and drop' }).click();
    await expect(director.locator('#app')).toHaveAttribute('data-pranks', '1');

    const invitation = await openGuestTown(director);
    await expect.poll(() =>
        director.getByRole('img', { name: 'Scan to join this town' }).evaluate((image: HTMLImageElement) =>
            image.naturalWidth
        )
    ).toBeGreaterThan(0);
    await director.getByRole('button', { name: 'Host match', exact: true }).click();
    await joinGuestTown(friend, invitation);
    await startGuestRound(director, [director, friend]);
});

test('a return visit asks the server about no file whose name carries a content hash', async ({ browserName, context, page, request }) => {
    test.skip(browserName !== 'chromium', 'Only tried in Chromium.');
    // An address of another build is answered with the page's HTML, which must not stay in the place of a script.
    const missing = await request.get('/assets/another-build-BmUv3x1A.js');
    expect(missing.headers()['content-type']).toContain('text/html');
    expect(missing.headers()['cache-control']).not.toMatch(/immutable|max-age=[1-9]/u);

    await page.goto('/', { waitUntil: 'networkidle' });

    const returning = await context.newPage();
    await returning.goto('/', { waitUntil: 'networkidle' });
    const assets = await returning.evaluate(() =>
        performance.getEntriesByType('resource')
            .filter(({ name }) => new URL(name).pathname.startsWith('/assets/'))
            .map((entry) => ({ name: entry.name, transferred: (entry as PerformanceResourceTiming).transferSize }))
    );
    // More than the two that the page's HTML names: its scripts load the rest.
    expect(assets.length).toBeGreaterThan(2);
    expect(assets.filter(({ transferred }) => transferred > 0)).toEqual([]);
});
