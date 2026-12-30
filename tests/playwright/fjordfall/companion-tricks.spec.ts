import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    drawBoot,
    picture
} from './studio-controls.ts';

async function openTricks(page: Page) {
    await page.goto('/#studio');
    for (
        const name of [
            'Ideas',
            'Use starter',
            'Make 3D',
            'Play in world',
            'Make a friend',
            'Here · Fjordfall',
            'My companion',
            'Tricks'
        ]
    ) {
        await button(page, name).click();
    }
}

test('remember a favourite trick offline and change the invitation without losing either trick', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openTricks(page);
    for (const [trick, move] of [['Ripple', 'Hop'], ['Twist', 'Spin']]) {
        await page.getByLabel('Trick name').fill(trick);
        await button(page, move).click();
        await button(page, 'Teach trick').click();
        const show = button(page, 'Show ' + trick);
        await show.click();
        const invite = button(page, 'Play ' + trick + ' again?');
        await expect(show).toBeEnabled();
        await expect(invite).toBeHidden();
        await show.click();
        await expect(invite).toBeEnabled({ timeout: 4500 });
        if (trick === 'Ripple') {
            await page.evaluate(async () => {
                await navigator.serviceWorker.ready;
            });
            await context.setOffline(true);
            await page.reload();
            for (const name of ['Enter world', 'My companion', 'Tricks']) {
                await button(page, name).click();
            }
        }
        await expect(invite).toBeInViewport({ ratio: .99 });
        await picture(page, 'invite-' + trick);
        await invite.click();
        await expect(button(page, 'Watch again')).toBeVisible();
        await button(page, 'Back').click();
    }
    await expect(button(page, 'Play Ripple again?')).toBeHidden();
    await button(page, 'Clear favourite').click();
    await expect(button(page, 'Play Twist again?')).toBeHidden();
    for (const name of ['Show Ripple', 'Show Twist']) {
        await expect(button(page, name)).toBeEnabled();
    }
});

test('teach a sequence, recall it after a rest and erase it on this device', async ({ page }) => {
    await openTricks(page);
    await expect(button(page, 'Teach trick')).toBeDisabled();
    await page.getByLabel('Trick name').pressSequentially('Ripple');
    await button(page, 'Try Hop then Spin').click();
    await expect(page.getByText('Hop · Spin', { exact: true })).toBeVisible();
    for (const name of ['Undo', 'Wiggle', 'Hop']) {
        await button(page, name).click();
    }
    await expect(page.getByText('Hop · Wiggle · Hop')).toBeVisible();
    await expect(page.getByLabel('Trick stage')).toBeVisible();
    await picture(page, 'teach');
    await button(page, 'Teach trick').click();
    await expect(button(page, 'Show Ripple')).toBeEnabled();
    await button(page, 'Back').click();
    await button(page, 'Fly').click();
    await button(page, 'Send home').click();
    await expect(button(page, 'Come along')).toBeEnabled();
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'Tricks', 'Show Ripple']) {
        await button(page, name).click();
    }
    await expect(page.getByRole('dialog')).toContainText('2/3 · Wiggle');
    await picture(page, 'recall');
    await expect(button(page, 'Forget Ripple')).toBeEnabled();
    await button(page, 'Forget Ripple').click();
    await button(page, 'Keep').click();
    await expect(button(page, 'Show Ripple')).toBeEnabled();
    await button(page, 'Forget Ripple').click();
    await button(page, 'Confirm forget Ripple').click();
    await expect(button(page, 'Show Ripple')).toHaveCount(0);
    await expect(button(page, 'Hop')).toBeEnabled();
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'Tricks']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Show Ripple')).toHaveCount(0);
});

for (const action of ['Copy', 'Forget']) {
    test(`Escape from ${action} keeps the unfinished trick and restores focus`, async ({ page }) => {
        await openTricks(page);
        const title = page.getByLabel('Trick name');
        await title.fill('Ripple');
        await button(page, 'Hop').click();
        await button(page, 'Teach trick').click();
        await title.fill('Wave');
        await button(page, 'Wiggle').click();
        await button(page, 'Spin').click();

        const trigger = button(page, action + ' Ripple');
        await trigger.press('Enter');
        await expect(button(page, action === 'Copy' ? 'Watch again' : 'Keep')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(title).toHaveValue('Wave');
        await expect(page.getByText('Wiggle · Spin')).toBeVisible();
        await expect(trigger).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(button(page, 'Tricks')).toBeFocused();
    });
}

test('copy my own boot with reduced motion, replay a missed turn and celebrate together', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    for (
        const name of [
            'Make 3D',
            'Play in world',
            'Make a friend',
            'Here · Fjordfall',
            'My companion',
            'Tricks'
        ]
    ) {
        await button(page, name).click();
    }
    await page.getByLabel('Trick name').pressSequentially('Twist');
    await button(page, 'Spin').click();
    await button(page, 'Hop').click();
    await button(page, 'Teach trick').click();
    await button(page, 'Copy Twist').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('status')).toHaveText('Watch me · 1/2 · Spin');
    await expect(button(page, 'Spin')).toBeDisabled();
    await expect(dialog).toContainText('Your turn');
    await button(page, 'Hop').click();
    await expect(dialog).toContainText('Try that move again');
    await button(page, 'Watch again').click();
    await expect(dialog).toContainText('Your turn');
    await button(page, 'Spin').click();
    await picture(page, 'copy');
    await button(page, 'Hop').click();
    await expect(dialog).toContainText('Perfect match');
    await picture(page, 'match');
    await button(page, 'Play again').click();
    await button(page, 'Back').click();
    await expect(button(page, 'Show Twist')).toBeEnabled();
    await button(page, 'Back').click();
    await button(page, 'Close').click();
    await expect(button(page, 'Edit world')).toBeVisible();
});

test('retry a temporary lesson in a scrolled book and keep repeated moves without overwriting a name', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await openTricks(page);
    const title = page.getByLabel('Trick name');
    const first = 'W'.repeat(20);
    await title.fill(first);
    await button(page, 'Spin').click();
    await button(page, 'Teach trick').click();
    await expect(button(page, 'Show ' + first)).toBeEnabled();

    await page.evaluate(() => {
        const open = indexedDB.open.bind(indexedDB);
        window.addEventListener('restore-companion-storage', () => {
            indexedDB.open = open;
        }, { once: true });
        indexedDB.open = (name, version) => {
            if (name === 'fjordfall-companions') {
                throw new Error('No lesson storage');
            }
            return open(name, version);
        };
    });
    await title.fill('Bounce');
    for (let i = 0; i < 5; i++) {
        await button(page, 'Hop').click();
    }
    await expect(button(page, 'Spin')).toBeDisabled();
    await button(page, 'Teach trick').click();
    await expect(page.getByRole('alert').filter({ hasText: 'session only' })).toBeVisible();
    // WebKit can round a scrolled control's edge by a fraction of a pixel.
    await expect(button(page, 'Retry saving')).toBeInViewport({ ratio: .99 });
    await expect(button(page, 'Retry saving')).toBeFocused();
    await page.evaluate(() => window.dispatchEvent(new Event('restore-companion-storage')));
    await button(page, 'Retry saving').click();
    await expect(button(page, 'Retry saving')).toBeHidden();
    await page.reload();
    for (const name of ['Enter world', 'My companion', 'Tricks']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Show Bounce')).toBeEnabled();
    await expect(button(page, 'Show ' + first)).toBeEnabled();
    await title.fill(' bounce ');
    await button(page, 'Spin').click();
    await expect(page.getByText('Choose a different name.')).toBeVisible();
    await expect(button(page, 'Teach trick')).toBeDisabled();
});

async function expectMoveLabelsToFit(page: Page) {
    for (const name of ['Hop', 'Spin', 'Wiggle', 'Undo']) {
        const control = button(page, name);
        const box = await control.boundingBox();
        expect.soft(box?.width).toBeGreaterThanOrEqual(44);
        expect.soft(box?.height).toBeGreaterThanOrEqual(44);
        const lines = await control.evaluate((element) => {
            const range = document.createRange();
            range.selectNodeContents(element);
            return range.getClientRects().length;
        });
        expect.soft(lines, name).toBe(1);
    }
}

test('Teach stays in place as names, errors and learned tricks fill a narrow book', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openTricks(page);
    const title = page.getByLabel('Trick name');
    const teach = button(page, 'Teach trick');
    await expect(teach).toBeDisabled();
    const anchor = await teach.boundingBox();
    await expectMoveLabelsToFit(page);
    await title.fill('Ripple');
    await button(page, 'Hop').click();
    await teach.click();
    await expect(button(page, 'Show Ripple')).toBeEnabled();
    await button(page, 'Spin').click();
    const wide = 'W'.repeat(20);
    await title.fill(wide);
    await expect(teach).toBeEnabled();
    const valid = await teach.boundingBox();
    expect.soft(valid).toEqual(anchor);
    await title.fill(' ripple ');
    await expect(page.getByText('Choose a different name.')).toBeVisible();
    await expect(teach).toBeDisabled();
    expect.soft(await teach.boundingBox()).toEqual(valid);
    await expectMoveLabelsToFit(page);
    await title.fill(wide);
    await teach.click();
    await expect(button(page, 'Show ' + wide)).toBeEnabled();
    expect.soft(await teach.boundingBox()).toEqual(anchor);
    await expect.soft(teach).toBeInViewport({ ratio: 1, timeout: 1000 });
    for (const action of ['Show ', 'Copy ', 'Forget ']) {
        const control = button(page, action + wide);
        await control.focus();
        await expect(control).toBeInViewport({ ratio: 0.99 });
        const box = await control.boundingBox();
        expect.soft(box?.width).toBeGreaterThanOrEqual(44);
        expect.soft(box?.height).toBeGreaterThanOrEqual(44);
    }

    await button(page, 'Forget Ripple').press('Enter');
    const forget = button(page, 'Forget ' + wide);
    await forget.press('Enter');
    await expect.soft(button(page, 'Confirm forget Ripple')).toBeHidden({ timeout: 1000 });
    await expect(button(page, 'Keep')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.soft(forget).toBeFocused({ timeout: 1000 });

    await page.setViewportSize({ width: 568, height: 320 });
    for (const control of [title, button(page, 'Wiggle'), forget]) {
        await control.focus();
        await expect.soft(control).toBeInViewport({ ratio: 0.99, timeout: 1000 });
        await expect.soft(teach).toBeInViewport({ ratio: 1, timeout: 1000 });
    }
});

test('preview edits immediately in landscape with reduced motion and replay the sequence on request', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 320 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openTricks(page);
    await page.getByLabel('Trick name').fill('Ripple');
    const cue = page.getByRole('dialog').getByRole('status');
    for (
        const [move, expected] of [
            ['Hop', '1/1 · Hop'],
            ['Spin', '2/2 · Spin'],
            ['Wiggle', '3/3 · Wiggle'],
            ['Undo', '2/2 · Spin']
        ]
    ) {
        await expect(button(page, move)).toBeInViewport({ ratio: .99 });
        await button(page, move).click();
        await expect(cue).toHaveText(expected, { timeout: 700 });
        await expect(cue).toBeInViewport({ ratio: 1 });
        expect(await button(page, 'Teach trick').isEnabled()).toBe(true);
    }
    await expect(page.getByText('Hop · Spin', { exact: true })).toBeInViewport({ ratio: .99 });
    await button(page, 'Preview').click();
    await expect(cue).toHaveText('1/2 · Hop');
    await expect(cue).toHaveText('2/2 · Spin');
    await button(page, 'Undo').click();
    await button(page, 'Undo').click();
    await expect(cue).toHaveText('Teach me a trick!');
    await expect(button(page, 'Preview')).toBeDisabled();
});
