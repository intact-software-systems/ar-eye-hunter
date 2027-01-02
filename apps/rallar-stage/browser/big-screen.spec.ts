import { expect, test, type Locator } from '@playwright/test';

import { setPageVisibility } from '../../../tests/playwright/page-visibility.ts';

import {
    closeEveryPage,
    CODE,
    HOST_AWAY,
    nameShow,
    openPerson,
    openScreen,
    openShow,
    putOnScreen
} from './stage-pages.ts';

const SENTENCE = 'Which of these four towns by the sea has the longest day in the middle of June, ' +
    'the shortest night in the year and, as every guest knows, the best buns of all?!';
const LONG_WORDS = 'DONAUDAMPFSCHIFFFAHRTSGESELLSCHAFTSKAPITÄN '.repeat(4).slice(0, 160);

test.afterEach(({ browser }) => closeEveryPage(browser));

test('the longest line and the code to join both fit on the big screen', async ({ browser }) => {
    const host = await openShow(browser, 'A show with quite a long name for a whole evening of fun');
    const screen = await openScreen(browser, host);
    await expect(screen.getByAltText(CODE)).toBeVisible();

    for (const line of [SENTENCE, LONG_WORDS]) {
        expect(line).toHaveLength(160);
        await putOnScreen(host, line);
        for (const size of [{ width: 1280, height: 720 }, { width: 1920, height: 790 }]) {
            await screen.setViewportSize(size);
            await expect(screen.getByText(line)).toBeInViewport({ ratio: 1 });
            await expect(screen.getByAltText(CODE)).toBeInViewport({ ratio: 1 });
        }
    }
});

test('the host opens the big screen in a window of its own, in the same browser', async ({ browser }) => {
    const host = await openShow(browser, 'Two windows');
    const opened = host.waitForEvent('popup');
    await host.getByRole('link', { name: 'Open the big screen' }).click();
    const screen = await opened;
    // A tab has a menu bar; a window that a page opened for itself has none, and hides nothing.
    expect(await screen.evaluate(() => window.menubar.visible)).toBe(false);
    await expect(host.getByRole('listitem')).toHaveText(['Big screen']);

    await putOnScreen(host, 'Side by side');
    await expect(screen.getByText('Side by side')).toBeVisible();
    await expect(screen.getByText(HOST_AWAY)).toBeHidden();
});

test('a second press leaves the running big screen alone, and a next show gets it', async ({ browser }) => {
    const host = await openShow(browser, 'The first show');
    const openLink = host.getByRole('link', { name: 'Open the big screen' });
    const opened = host.waitForEvent('popup');
    await openLink.click();
    const screen = await opened;
    await putOnScreen(host, 'Stay in sight');
    await expect(screen.getByText('Stay in sight')).toBeVisible();

    let isReloaded = false;
    screen.on('domcontentloaded', () => (isReloaded = true));
    await openLink.click();
    await screen.waitForTimeout(2_000);
    expect(isReloaded).toBe(false);
    await expect(screen.getByText('Stay in sight')).toBeVisible();
    expect(screen.url()).not.toContain('invite');

    await host.getByRole('button', { name: 'End the show' }).click();
    await host.getByRole('button', { name: 'End it for everyone' }).click();
    await host.getByRole('button', { name: 'Open another show' }).click();
    await nameShow(host, 'The second show');
    await openLink.click();
    await expect(screen.getByRole('heading', { name: 'The second show' })).toBeVisible();
});

test('the big screen asks people to join until the first line, and can be read from afar', async ({ browser }) => {
    const host = await openShow(browser, 'From afar');
    const screen = await openScreen(browser, host);
    await expectReadableFromAfar(screen.getByRole('heading', { name: 'Point your phone here to join' }));
    await expect(screen.getByAltText(CODE)).toBeInViewport({ ratio: 1 });

    await setPageVisibility(host, 'hidden');
    await expectReadableFromAfar(screen.getByText(HOST_AWAY));
    await setPageVisibility(host, 'visible');
    await expect(screen.getByText(HOST_AWAY)).toBeHidden();

    await host.getByRole('button', { name: 'End the show' }).click();
    await host.getByRole('button', { name: 'End it for everyone' }).click();
    await expectReadableFromAfar(screen.getByRole('heading', { name: 'The show has ended' }));
    await expectReadableFromAfar(screen.getByText('See you next time.'));
});

test('a big screen without a server says so for all to read, and its button shows the focus', async ({ browser }) => {
    const host = await openShow(browser, 'No server');
    const link = await host.getByRole('link', { name: 'Open the big screen' }).getAttribute('href');
    const screen = await openPerson(browser, 'about:blank');
    await screen.route(({ pathname }) => pathname.startsWith('/api/'), (route) => route.abort());
    await screen.goto(link!);
    await expectReadableFromAfar(screen.getByText('Can’t reach the server. Check your connection and try again.'));

    await screen.keyboard.press('Tab');
    const retry = screen.getByRole('button', { name: 'Try again' });
    await expect(retry).toBeFocused();
    await expect(retry).toHaveCSS('outline-color', 'rgb(246, 243, 234)');
});

/** At least 30 px of the 720 that the test's screen is high. */
async function expectReadableFromAfar(text: Locator): Promise<void> {
    await expect(text).toBeVisible();
    const fontSize = await text.evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
    expect(fontSize).toBeGreaterThanOrEqual(30);
}
