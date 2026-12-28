import { expect, test, type Page, type Request } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { readFullStackConfig } from './full-stack-helpers.ts';

const config = readFullStackConfig();
const scope = { applicationId: 'pickup-event', workspaceId: 'nearby-pickup' };
const example = '/@fs' + fileURLToPath(new URL('../../../examples/pickup-event/index.html', import.meta.url));

test.beforeEach(() => {
    test.skip(!config.enabled, config.skipReason);
    test.skip(process.env.RALLAR_BLACK_BOX_PICKUP_DISCOVERY !== '1', 'Requires the isolated pickup discovery profile.');
});

async function openPickup(page: Page, { temporaryRooms } = { temporaryRooms: true }): Promise<void> {
    await page.route('**/event.json', (route) =>
        route.fulfill({
            json: { scope, apiBaseUrl: config.apiBaseUrl, nearby: true, temporaryRooms }
        }));
    await page.goto(example);
}

async function showNearby(host: Page, label: string): Promise<void> {
    await host.getByLabel('Public label').fill(label);
    await host.getByRole('button', { name: 'Show nearby' }).click();
    await expect(host.getByText('Visible nearby.')).toBeVisible();
}

async function findGathering(host: Page, visitor: Page): Promise<number> {
    let writes = 0;
    const countWrites = (request: Request) => {
        if (['POST', 'PUT', 'DELETE'].includes(request.method()) && request.url().includes('/api/state/')) {
            writes++;
        }
    };
    visitor.on('request', countWrites);
    const started = performance.now();
    await visitor.getByRole('button', { name: 'Find nearby' }).click();
    const result = visitor.getByRole('button', { name: 'Blue table' });
    await expect(result).toBeEnabled();
    const elapsed = performance.now() - started;
    await result.click();
    await expect(visitor.getByText('Request entry or ask the host of Blue table for a private link.')).toBeVisible();
    visitor.off('request', countWrites);
    expect(writes).toBe(0);
    await host.getByRole('button', { name: 'Stop sharing' }).click();
    await expect(visitor.getByText('No nearby rooms found.')).toBeVisible({ timeout: 10_000 });
    await expect(visitor.getByRole('button', { name: 'Request entry' })).toBeHidden();
    return elapsed;
}

test('finding a gathering grants no seat and a private visit survives court entry and reload', async ({ page, browser, baseURL }) => {
    const visitor = await browser.newPage({ baseURL });
    try {
        await Promise.all([openPickup(page), openPickup(visitor)]);
        await page.getByRole('button', { name: 'Host a gathering' }).click();
        const share = page.getByLabel('Gathering invitation');
        await expect(share).toBeVisible();
        const invitation = await share.inputValue();
        await showNearby(page, 'Blue table');
        const searchMs = await findGathering(page, visitor);
        const started = performance.now();
        await visitor.goto(invitation);
        const join = visitor.getByRole('button', { name: 'Join gathering' });
        await expect(join).toBeEnabled();
        const linkMs = performance.now() - started;
        await test.info().attach('pickup-entry-ms', {
            body: JSON.stringify({ searchMs, linkMs }),
            contentType: 'application/json'
        });
        await join.click();
        await expect(visitor.getByRole('status')).toHaveText('Gathering · 2 players');
        await expect(visitor.getByRole('button', { name: 'Show nearby' })).toBeHidden();
        await page.reload();
        await expect(share).toBeVisible();
        expect((await share.inputValue()) === invitation).toBe(true);
        await page.getByRole('link', { name: 'Host a pickup event' }).click();
        await page.getByRole('button', { name: 'Create pickup event' }).click();
        await showNearby(page, 'Open courts');
        await visitor.goto(await page.getByLabel('Participant invitation').inputValue());
        await visitor.getByRole('button', { name: 'Join event' }).click();
        await visitor.getByRole('button', { name: 'Join queue' }).click();
        await visitor.getByRole('button', { name: /^Enter / }).click();
        await expect(visitor.getByRole('status')).toContainText('Court assigned');
        await visitor.getByRole('link', { name: 'Return to gathering' }).click();
        await expect(visitor.getByRole('status')).toHaveText('Gathering · 2 players');
        await visitor.reload();
        await expect(visitor.getByRole('status')).toHaveText('Gathering · 2 players');
        await expect(join).toBeHidden();
    }
    finally {
        await visitor.close();
    }
});

test('an expired gathering no longer offers its invitation and cannot be resumed', async ({ page }) => {
    await page.route('**/event.json', (route) =>
        route.fulfill({
            json: {
                scope: { ...scope, applicationId: 'pickup-expiry' },
                apiBaseUrl: config.apiBaseUrl,
                temporaryRooms: true
            }
        }));
    await page.goto(example);
    await page.getByRole('button', { name: 'Host a gathering' }).click();
    const share = page.getByLabel('Gathering invitation');
    await expect(share).toBeVisible();
    await expect(share).toBeHidden({ timeout: 12_000 });
    await expect(page.getByRole('status')).toContainText('Your seat has ended.', { timeout: 5000 });
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('Pickup unavailable.');
    await expect(share).toBeHidden();
    await page.getByRole('link', { name: 'Host a pickup event' }).click();
    await expect(page.getByRole('button', { name: 'Host a gathering' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Return to gathering' })).toBeHidden({ timeout: 1000 });
});

async function requestPickup(visitor: Page, label: string): Promise<string> {
    await visitor.getByRole('button', { name: 'Find nearby' }).click();
    await visitor.getByRole('button', { name: label, exact: true }).click();
    await visitor.getByLabel('Name for the host').fill('Alex');
    await visitor.getByRole('button', { name: 'Request entry' }).click();
    const code = visitor.getByLabel('Matching code');
    await expect(code).toHaveText(/^[a-f0-9]{6}$/);
    return code.innerText();
}

test('nearby pickup namesakes match the correct host decision and can resume a pending request', async ({ page, browser, baseURL }) => {
    const first = await browser.newPage({ baseURL });
    const second = await browser.newPage({ baseURL });
    try {
        const visitor = { temporaryRooms: false };
        await Promise.all([openPickup(page), openPickup(first, visitor), openPickup(second, visitor)]);
        await expect(second.getByRole('button', { name: 'Find nearby' })).toBeVisible();
        await expect(second.getByRole('button', { name: 'Host a gathering' })).toBeHidden();
        await page.getByRole('button', { name: 'Host a gathering' }).click();
        await showNearby(page, 'Woodland');
        const a = await requestPickup(first, 'Woodland');
        const b = await requestPickup(second, 'Woodland');
        expect(a).not.toBe(b);
        await second.reload();
        await expect(second.getByLabel('Matching code')).toHaveText(b);
        const approve = page.getByRole('button', { name: 'Approve Alex ' + b });
        await expect(approve).toBeVisible();
        await expect(page.getByRole('status')).toHaveText('Gathering · 1 player', { timeout: 2000 });
        await page.getByRole('button', { name: 'Decline Alex ' + a }).click();
        await expect(first.getByText('Your request was declined.')).toBeVisible();
        await approve.click();
        await expect(second.getByRole('status')).toHaveText('Gathering · 2 players');
        await expect(second.getByRole('button', { name: 'Show nearby' })).toBeHidden();
        await first.goto(second.url());
        await expect(first.getByText('Ask the gathering host for a private link.')).toBeVisible();
        await page.getByRole('button', { name: 'Stop sharing' }).click();
        await second.reload();
        await expect(second.getByRole('status')).toHaveText('Gathering · 2 players');
        await second.getByRole('link', { name: 'Host a pickup event' }).click();
        await expect(second.getByRole('button', { name: 'Host a gathering' })).toBeHidden();
        await second.getByRole('link', { name: 'Return to gathering' }).click();
        await expect(second.getByRole('status')).toHaveText('Gathering · 2 players');
    }
    finally {
        await Promise.all([first.close(), second.close()]);
    }
});

test('pickup event applicants can cancel and an approved visitor enters without a private link', async ({ page, browser, baseURL }) => {
    const visitor = await browser.newPage({ baseURL });
    const other = await browser.newPage({ baseURL });
    try {
        await Promise.all([openPickup(page), openPickup(visitor), openPickup(other)]);
        await page.getByRole('button', { name: 'Create pickup event' }).click();
        await showNearby(page, 'Courtside');
        const withdrawn = await requestPickup(other, 'Courtside');
        const button = page.getByRole('button', { name: 'Approve Alex ' + withdrawn });
        await expect(button).toBeVisible();
        await other.getByRole('button', { name: 'Cancel request' }).click();
        await expect(other.getByText('Your request was cancelled.')).toBeVisible();
        await expect(button).toBeHidden();
        const code = await requestPickup(visitor, 'Courtside');
        await page.getByRole('button', { name: 'Approve Alex ' + code }).click();
        await visitor.getByRole('button', { name: 'Join queue' }).click();
        await expect(visitor.getByRole('status')).toContainText('Your court is ready');
        await visitor.reload();
        await visitor.getByRole('button', { name: /^Enter / }).click();
        await expect(visitor.getByRole('status')).toContainText('Court assigned');
    }
    finally {
        await Promise.all([visitor.close(), other.close()]);
    }
});
