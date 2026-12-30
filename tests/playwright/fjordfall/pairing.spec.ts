import {
    chromium,
    expect,
    test as base,
    type Page
} from '@playwright/test';

import { button, picture } from './studio-controls.ts';

const test = base.extend<{ other: Page; }>({
    other: async ({ browser, browserName, baseURL }, use) => {
        const args = ['--enable-unsafe-swiftshader'];
        if (process.env.CI && process.platform === 'linux') {
            // Linux CI cannot resolve mDNS between engines. Give only the isolated Chromium peer a direct ICE candidate.
            args.push('--disable-features=WebRtcHideLocalIpsWithMdns');
        }
        const desktop = browserName === 'webkit' ? await chromium.launch({ args }) : undefined;
        const other = await (desktop ?? browser).newPage({ baseURL, viewport: { width: 390, height: 844 } });
        try {
            await use(other);
        }
        finally {
            await other.close();
            await desktop?.close();
        }
    }
});
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

async function openLibrary(page: Page) {
    await page.goto('/#studio');
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
}

function observeAvailability(element: Element) {
    const states: string[] = [];
    const observer = new MutationObserver(() => {
        const state = element.matches(':disabled') ? 'disabled' : 'enabled';
        if (states.at(-1) !== state) {
            states.push(state);
        }
    });
    for (let target: Element | null = element; target; target = target.parentElement) {
        observer.observe(target, { attributes: true, attributeFilter: ['disabled'] });
    }
    return { observer, states };
}

test('transfer stays available after saving a world and opens on the first tap', async ({ page }) => {
    await openLibrary(page);
    await page.getByLabel('Save in folder').fill('Island lagoon');
    const transfer = button(page, 'Transfer between devices');
    await expect(transfer).toBeEnabled();
    const availability = await transfer.evaluateHandle(observeAvailability);
    await button(page, 'Save world').click();
    await transfer.click();
    const states = await availability.evaluate(({ observer, states }) => {
        observer.disconnect();
        return states;
    });
    await availability.dispose();
    expect(states).toEqual(['disabled', 'enabled']);
    const picker = page.getByLabel('Send a copy');
    await expect(picker).toBeEnabled();
    await expect(picker).toContainText('Island lagoon / Fjordfall');
    const panel = page.getByRole('region', { name: 'Transfer between devices' });
    await button(page, 'Cancel transfer').scrollIntoViewIfNeeded();
    await expect(button(page, 'Make pairing code')).toBeInViewport();
    await expect.soft(button(page, 'Make reply code')).toBeHidden({ timeout: 1400 });
    await expect(button(page, 'Send')).toHaveAttribute('aria-pressed', 'true', { timeout: 1400 });
    await button(page, 'Receive').click();
    await expect(page.getByLabel('Paste pairing code')).toBeVisible();
    await expect(picker).toBeHidden();
    await expect(button(page, 'Make reply code')).toBeDisabled();
    expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await picture(page, 'device-transfer');
});

test('transfer offers saves made in another tab while the library was closed', async ({ page, context }) => {
    await openLibrary(page);
    await expect(button(page, 'Transfer between devices')).toBeEnabled();
    await expect(button(page, 'Back up library')).toBeDisabled();
    await button(page, 'Close').click();

    const other = await context.newPage();
    await openLibrary(other);
    await other.getByLabel('Save in folder').fill('Other tab');
    await button(other, 'Save world').click();
    await expect(button(other, 'Open a copy')).toBeVisible();
    await other.close();

    await button(page, 'Worlds').click();
    await button(page, 'Transfer between devices').click();
    await expect(page.getByLabel('Send a copy')).toContainText('Other tab / Fjordfall');
});

async function pair(sender: Page, receiver: Page, choice: 'world' | 'all' | 'creation' = 'world') {
    await button(sender, 'Transfer between devices').click({ timeout: 2000 });
    await button(receiver, 'Transfer between devices').click();
    if (choice === 'all') {
        await sender.getByLabel('Send a copy').selectOption('*');
    }
    else if (choice === 'creation') {
        const picker = sender.getByLabel('Send a copy');
        const value = await picker.getByRole('option', { name: /· Creation/ }).getAttribute('value');
        await picker.selectOption(value!);
    }
    await button(sender, 'Make pairing code').click();
    const offer = sender.getByLabel('Your pairing code');
    await expect(offer).toBeVisible();
    if (choice === 'all') {
        await expect(sender.getByText('Sending all 36 versions, including history.')).toBeVisible();
    }
    else {
        await expect(sender.getByText(new RegExp('Sending one ' + choice + ' from'))).toBeVisible();
    }
    await receiver.getByLabel('Paste pairing code').fill(await offer.inputValue());
    await button(receiver, 'Make reply code').click();
    const answer = receiver.getByLabel('Your reply code');
    await expect(answer).toBeVisible();
    await sender.getByLabel('Paste reply code').fill(await answer.inputValue());
    await button(sender, 'Send now').click();
    await expect(sender.getByRole('region', { name: 'Transfer between devices' }).getByRole('status')).toHaveText(
        /Sending for review|Delivered for review/,
        { timeout: 12000 }
    );
    await expect(receiver.getByRole('region', { name: 'Review backup' })).toBeVisible({ timeout: 15000 });
    await expect(sender.getByText(/Delivered for review/)).toBeVisible();
}
test('pair two independent browsers and review a single saved world before adding it', async ({ page, other: receiver }) => {
    await openLibrary(page);
    await openLibrary(receiver);
    await page.getByLabel('Save in folder').fill('Cove');
    await button(page, 'Save world').click();
    await button(page, 'Save next version').click();
    await expect(page.getByText('2 versions', { exact: true })).toBeVisible();
    await pair(page, receiver);
    await expect(receiver.getByRole('region', { name: 'Review backup' })).toContainText('1 new version');
    await expect(button(receiver, 'Open a copy')).toHaveCount(0);
    await button(receiver, 'Restore versions').click();
    await expect(button(receiver, 'Open a copy')).toHaveCount(1);
});
test('closing the library discards pending codes and the entire library selection', async ({ page }) => {
    await openLibrary(page);
    await button(page, 'Save world').click();
    await button(page, 'Transfer between devices').click();
    await page.getByLabel('Send a copy').selectOption('*');
    await button(page, 'Make pairing code').click();
    await expect(page.getByLabel('Your pairing code')).toBeVisible();
    const summary = page.getByText('My library', { exact: true });
    await summary.click();
    await summary.click();
    await expect(page.getByLabel('Your pairing code')).toHaveCount(0);
    await button(page, 'Transfer between devices').click();
    await expect(page.getByLabel('Send a copy')).not.toHaveValue('*');
    await button(page, 'Receive').click();
    await page.getByLabel('Paste pairing code').fill('wrong');
    await button(page, 'Make reply code').click();
    await expect(page.getByText(/Check the pairing code/)).toBeVisible();
    await button(page, 'Close transfer').click();
    await expect(button(page, 'Transfer between devices')).toBeVisible();
});

test('send a multi-chunk library with history and cancel before importing', async ({ other: page, page: receiver }) => {
    await openLibrary(page);
    await openLibrary(receiver);
    const { createWorld } = await import('../../../apps/fjordfall/src/world/fjord-world.ts');
    const world = createWorld('reef');
    const versions = Array.from(
        { length: 36 },
        (_, index) => ({
            format: 1,
            id: 'v' + index,
            parent: index ? 'v' + (index - 1) : '',
            folder: 'Reef',
            kind: 'World',
            world
        })
    );
    const buffer = Buffer.from(JSON.stringify({ format: 'fjordfall-library-1', versions }));
    expect(buffer.length).toBeGreaterThan(262144);
    await page.getByLabel('Restore library backup').setInputFiles({
        name: 'reef.json',
        mimeType: 'application/json',
        buffer
    });
    await button(page, 'Restore versions').click();
    await expect(page.getByText('36 versions', { exact: true })).toBeVisible();
    await pair(page, receiver, 'all');
    await expect(receiver.getByRole('region', { name: 'Review backup' })).toContainText('36 new versions');
    await button(receiver, 'Cancel restore').click();
    await expect(button(receiver, 'Open a copy')).toHaveCount(0);
});
test('leaving Worlds closes a pending pairing', async ({ page }) => {
    await openLibrary(page);
    await button(page, 'Save world').click();
    await button(page, 'Transfer between devices').click();
    await button(page, 'Make pairing code').click();
    await expect(page.getByLabel('Your pairing code')).toBeVisible();
    await page.keyboard.press('Escape');
    await button(page, 'Worlds').click();
    await expect(page.getByLabel('Your pairing code')).toHaveCount(0);
});

test('a cancelled receiver leaves a short bounded wait and a file recovery option', async ({ page, browser, baseURL }) => {
    const receiver = await browser.newPage({ baseURL });
    await openLibrary(page);
    await openLibrary(receiver);
    await button(page, 'Save world').click();
    await button(page, 'Transfer between devices').click();
    await button(receiver, 'Transfer between devices').click();
    await button(page, 'Make pairing code').click();
    await receiver.getByLabel('Paste pairing code').fill(await page.getByLabel('Your pairing code').inputValue());
    await button(receiver, 'Make reply code').click();
    const reply = await receiver.getByLabel('Your reply code').inputValue();
    await button(receiver, 'Cancel transfer').click();
    await page.getByLabel('Paste reply code').fill(reply);
    await button(page, 'Send now').click();
    await expect(page.getByText(/Transfer interrupted.*backup file/)).toBeVisible({ timeout: 18500 });
    await expect(button(page, 'Back up library')).toBeEnabled();
    await expect(button(receiver, 'Open a copy')).toHaveCount(0);
    const download = page.waitForEvent('download');
    await button(page, 'Back up library').click();
    const backup = await download;
    const path = test.info().outputPath('recovered.json');
    await backup.saveAs(path);
    await receiver.getByLabel('Restore library backup').setInputFiles(path);
    await button(receiver, 'Restore versions').click();
    await expect(button(receiver, 'Open a copy')).toHaveCount(1);
    await receiver.close();
});

test('send just a trout creation and place it without sending the source world', async ({ page, other }) => {
    await openLibrary(other);
    await page.goto('/#studio');
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Worlds').click();
    await page.getByText('My library', { exact: true }).click();
    await page.getByLabel('Library name').fill('Silver trout');
    await button(page, 'Save creation').click();
    await expect(button(page, 'Place a copy')).toBeVisible();
    await button(page, 'Save world').click();
    await expect(button(page, 'Open a copy')).toBeVisible();
    await pair(page, other, 'creation');
    const preview = other.getByRole('region', { name: 'Review backup' });
    await expect(preview.getByRole('listitem')).toHaveCount(1);
    await expect(preview).toContainText('Silver trout');
    await button(other, 'Restore versions').click();
    await button(other, 'Place a copy').click();
    await button(other, 'Place').click();
    await button(other, 'Build tools').click();
    await expect(button(other, 'Edit creation')).toBeVisible();
});
