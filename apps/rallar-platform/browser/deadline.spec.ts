import { expect, test } from '@playwright/test';

test('the deadline lesson and agent artifacts agree with scripts off', async ({ page, request }) => {
    await page.goto('/');
    await expect(page.getByRole('link', { name: /deadline/i })).toBeVisible();
    await page.getByRole('link', { name: /deadline/i }).click();
    await expect(page).toHaveURL(/\/deadline\/$/);
    await page.reload();
    const index = await (await request.get('/examples.json')).json();
    const lesson = index.find((entry: { canonical: string; }) => entry.canonical.endsWith('/deadline/'));
    const markdown = await (await request.get(new URL(lesson.markdown).pathname)).text();
    for (
        const fact of [
            lesson.task,
            lesson.revision,
            lesson.environment,
            lesson.limit,
            'poll-authority.test.ts',
            'rallar.compareDeadline'
        ]
    ) {
        await expect(page.locator('main')).toContainText(fact);
        expect(markdown).toContain(fact);
    }
    expect(await (await request.get('/sitemap.xml')).text()).toContain(lesson.canonical);
    await page.goto('/agents/');
    await page.getByRole('link', { name: lesson.task }).click();
    await page.getByRole('link', { name: 'Verify behavior' }).click();
    await expect(page).toHaveURL(/\/deadline\/#verify$/);
    if (process.env.PLATFORM_DEMO !== 'local') {
        await expect(page.getByRole('link', { name: 'Try a delayed ballot' })).toHaveCount(0);
        expect((await request.get('/poll/')).status()).toBe(404);
    }
});

test.describe('local deadline exercise', () => {
    test.use({ javaScriptEnabled: true });
    test.skip(process.env.PLATFORM_DEMO !== 'local', 'Local exercises disabled');

    test('two tabs deliver the same vote on opposite sides of the cutoff without sharing state', async ({ page }) => {
        await page.goto('/deadline/');
        await page.getByRole('link', { name: 'Try a delayed ballot' }).click();
        const other = await page.context().newPage();
        await other.goto(page.url());
        for (const tab of [page, other]) {
            await tab.getByRole('button', { name: 'Hold Yes' }).click();
            await expect(tab.getByRole('status')).toContainText('1 second left');
        }
        await page.getByRole('button', { name: 'Deliver at cutoff' }).click();
        await expect(page.getByRole('status')).toContainText('Yes 0 · No 0 · Your vote: late');
        await expect(page.getByRole('button', { name: 'Deliver now' })).toBeDisabled();
        await other.getByRole('button', { name: 'Deliver now' }).click();
        await expect(other.getByRole('status')).toContainText('Yes 1 · No 0 · Your vote: accepted');
        await page.getByRole('link', { name: 'Start over' }).click();
        await expect(page.getByRole('button', { name: 'Hold Yes' })).toBeEnabled();
        await expect(other.getByRole('status')).toContainText('accepted');
        await expect(page.evaluate(() => [localStorage.length, sessionStorage.length])).resolves.toEqual([0, 0]);
    });

    test('a blocked exercise script leaves the lesson accessible', async ({ page }) => {
        await page.route('**/*.js', (route) => route.abort());
        await page.goto('/poll/');
        await expect(page.getByRole('button', { name: 'Hold Yes' })).toBeDisabled();
        await page.getByRole('link', { name: 'Back to lesson' }).click();
        await expect(page.locator('main')).toContainText('PollAuthority');
    });
});
