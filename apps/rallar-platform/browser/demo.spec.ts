import { expect, test } from '@playwright/test';

test.use({ javaScriptEnabled: true });

test('a private controller moves one marker without putting a room in the lesson', async ({ browser, page, request }) => {
    test.setTimeout(120000);
    await page.goto('/');
    if (process.env.PLATFORM_DEMO !== 'local') {
        await expect(page.getByText('Try it')).toHaveCount(0);
        expect((await request.get('/demo/')).status()).toBe(404);
        return;
    }
    await page.getByText('Try it').click();
    await page.getByText('Start display').click();
    const invitation = page.getByLabel('Controller link');
    await expect(invitation).toBeVisible({ timeout: 30000 });
    const url = await invitation.inputValue();
    const sameProfile = await page.context().newPage();
    await sameProfile.goto(url);
    await expect(sameProfile.getByText('Open this invitation in a separate browser profile.')).toBeVisible({
        timeout: 30000
    });
    await sameProfile.close();
    const phone = await browser.newPage({
        javaScriptEnabled: true,
        hasTouch: true,
        viewport: { width: 360, height: 720 }
    });
    const watch = url.replace('join=', 'watch=');
    await phone.goto(watch);
    await expect.soft(phone.getByText('Invitation unavailable'), 'fresh watch link').toBeVisible();
    await phone.goto('about:blank');
    await phone.goto(url);
    await phone.getByText('Join as controller').click();
    const pad = phone.getByRole('button', { name: 'Move marker' });
    await pad.press('ArrowRight', { timeout: 30000 });
    await expect(page.locator('output')).toHaveText('55, 50', { timeout: 20000 });
    const third = await browser.newPage({ javaScriptEnabled: true });
    await third.goto('about:blank');
    await third.goto(url);
    await expect(third.getByText('Invitation unavailable')).toBeVisible();
    const fields = new URLSearchParams(new URL(url).hash.slice(1));
    for (const path of ['/connect/', '/agents/']) {
        const text = await (await request.get(path)).text();
        expect(text).not.toContain(fields.get('join'));
        expect(text).not.toContain(fields.get('groupId'));
    }
    await phone.context().setOffline(true);
    await expect.poll(() => phone.evaluate(() => navigator.onLine)).toBe(false);
    await pad.press('ArrowDown');
    await expect(phone.locator('output')).toHaveText('55, 55');
    await phone.context().setOffline(false);
    await expect(page.locator('output')).toHaveText('55, 55', { timeout: 30000 });
    const resume = phone.getByRole('button', { name: 'Resume controller' });
    const entryEffects: string[] = [];
    phone.on('websocket', () => entryEffects.push('socket'));
    phone.on('request', (request) => {
        if (request.method() !== 'GET') {
            entryEffects.push(request.method());
        }
    });
    const secret = fields.get('join')!;
    expect(await phone.evaluate((secret) => JSON.stringify(history.state).includes(secret), secret)).toBe(false);
    await phone.reload();
    expect(new URL(phone.url()).search).toBe('');
    expect(new URL(phone.url()).hash).toBe('');
    await expect(resume).toBeVisible();
    await expect(pad).toBeHidden();
    expect(entryEffects).toEqual([]);
    await resume.click();
    await pad.press('ArrowLeft', { timeout: 30000 });
    await expect(page.locator('output')).toHaveText('45, 50', { timeout: 20000 });
    await phone.goto('about:blank');
    await phone.goto(watch);
    await expect.soft(phone.getByText('Invitation unavailable'), 'saved watch link').toBeVisible();
    await phone.goto('about:blank');
    await phone.clock.install({ time: Date.now() + 600000 });
    await phone.route('**/groups/*', (route) => route.fulfill({ status: 410 }), { times: 1 });
    await phone.goto(url);
    await expect(phone.getByText('Invitation unavailable')).toBeVisible();
    await expect(resume).toBeHidden();

    await phone.goto('about:blank');
    await phone.goto(url);
    await expect(resume).toBeVisible();
    expect(new URL(phone.url()).hash).toBe('');
    expect(await phone.evaluate((secret) => JSON.stringify(history.state).includes(secret), secret)).toBe(false);
    await resume.click();
    await pad.press('ArrowUp', { timeout: 30000 });
    await expect(page.locator('output')).toHaveText('50, 45', { timeout: 20000 });

    await page.getByText('Close room').click();
    await expect(invitation).toBeHidden();
    await expect(pad).toBeHidden({ timeout: 15000 });
    await phone.goto('about:blank');
    await phone.goto(url);
    await expect(phone.getByText('Invitation unavailable')).toBeVisible();
    await expect(resume).toBeHidden();
    await third.goto('about:blank');
    await third.goto(url);
    await expect(third.getByText('Invitation unavailable')).toBeVisible();
    await third.close();
    await phone.close();
});
