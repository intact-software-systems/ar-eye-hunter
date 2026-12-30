import {
    expect,
    test,
    type Page
} from '@playwright/test';

test.beforeEach(async ({ page }) => {
    await page.route('/previous', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Previous</h1>' }));
    await page.goto('/previous');
    await page.goto('/');
    await page.getByRole('button', { name: /Four in a Row/ }).click();
    await expect(page.getByRole('heading', { name: 'Choose opponent' })).toBeVisible();
});

async function setup(page: Page) {
    await page.getByRole('button', { name: 'Same Screen' }).click();
    await page.getByLabel('Player 1').fill('Ari');
}

test('Back restores library focus and allows native departure', async ({ page }) => {
    await page.goBack();
    await expect(page.getByRole('button', { name: /Four in a Row/ })).toBeFocused();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Previous' })).toBeVisible();
});

test('setup Back retains the draft on Forward and visible re-entry', async ({ page }) => {
    await setup(page);
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Choose opponent' })).toBeFocused();
    await page.goForward();
    await expect(page.getByLabel('Player 1')).toHaveValue('Ari');
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByRole('button', { name: 'Same Screen' }).click();
    await expect(page.getByLabel('Player 1')).toHaveValue('Ari');
});

test('Stay preserves the first move and Leave invalidates Forward', async ({ page }) => {
    await setup(page);
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.getByRole('button', { name: /^Column 1 / }).click();
    await page.goBack();
    await expect(page.getByRole('button', { name: 'Stay' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('listitem')).toHaveCount(1);
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByRole('button', { name: 'Leave', exact: true }).click();
    await expect(page.getByLabel('Player 1')).toHaveValue('Ari');
    await page.goForward();
    await expect(page.getByLabel('Player 1')).toHaveValue('Ari');
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Choose opponent' })).toBeVisible();
});

for (const [action, steps] of [['Resign', 3], ['Back', 3], ['Resign', 2]] as const) {
    test(`jumping back ${steps} entries dismisses the ${action} prompt and preserves play`, async ({ page }) => {
        await setup(page);
        await page.getByRole('button', { name: /Start game/ }).click();
        await page.getByRole('button', { name: /^Column 1 / }).click();
        await page.getByRole('button', { name: action, exact: true }).click();
        await expect(page.getByRole('dialog')).toBeVisible();

        await page.evaluate((steps) => history.go(-steps), steps);
        await expect(page.getByRole('dialog')).toBeHidden();
        await expect(page.getByRole('status')).toContainText('Player 2’s turn');
        await page.getByRole('button', { name: /^Column 2 / }).click();
        await expect(page.getByRole('listitem')).toHaveCount(2);
    });
}

test('Back from victory goes directly to populated setup', async ({ page }) => {
    await setup(page);
    await page.getByRole('button', { name: /Start game/ }).click();
    for (const column of [1, 2, 1, 2, 1, 2, 1]) {
        await page.getByRole('button', { name: new RegExp('^Column ' + column + ' ') }).click();
    }
    await expect(page.getByRole('status')).toContainText('Ari won');
    await page.goBack();
    await expect(page.getByLabel('Player 1')).toHaveValue('Ari');
});

test('Back closes help and resignation, then a second Back cancels departure', async ({ page }) => {
    const help = page.getByText('How to play');
    await help.click();
    await expect(page.getByText(/Red starts/)).toBeVisible();
    await page.goBack();
    await expect(help).toBeFocused();
    await expect(page.getByText(/Red starts/)).toBeHidden();
    await setup(page);
    await page.getByRole('button', { name: /Start game/ }).click();
    const resign = page.getByRole('button', { name: 'Resign', exact: true });
    await resign.click();
    await expect(page.getByRole('button', { name: 'Confirm resignation' })).toBeVisible();
    await page.goBack();
    await expect(resign).toBeFocused();
    await page.goBack();
    await page.goBack();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('status')).toContainText('Ari’s turn');
    await resign.click();
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByRole('status')).toContainText('Player 2’s turn');
    await page.goBack();
    await page.getByRole('button', { name: 'Leave', exact: true }).click();
    await expect(page.getByLabel('Player 2')).toHaveValue('Ari');
});

test('opening Same Screen from help leaves one opponent entry and no duplicate stops', async ({ page }) => {
    await page.getByText('How to play').click();
    await setup(page);
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Choose opponent' })).toBeFocused();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
});

test('reload discards an unfinished match and does not trap the library', async ({ page }) => {
    await setup(page);
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.getByRole('button', { name: /^Column 1 / }).click();
    expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain('Ari');
    const warning = page.waitForEvent('dialog');
    const reload = page.reload();
    const dialog = await warning;
    expect(dialog.type()).toBe('beforeunload');
    await dialog.accept();
    await reload;
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
    await page.goForward();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Previous' })).toBeVisible();
});

test('Forward cannot replace a Computer match with an earlier Same Screen draft', async ({ page }) => {
    await setup(page);
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Choose opponent' })).toBeFocused();
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.getByRole('button', { name: /^Column 1 / }).click();
    await expect(page.getByRole('listitem').first()).toBeVisible();
    await page.goForward();
    await expect(page.getByRole('listitem').first()).toBeVisible();
});

async function inviteDuringPlay(page: Page) {
    await page.evaluate(() => {
        location.hash = '#rallar-event?invite=example';
    });
    await expect(page).toHaveURL('/');
}

test('Stay preserves the match after an invitation during play', async ({ page }) => {
    await setup(page);
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.getByRole('button', { name: /^Column 1 / }).click();
    await inviteDuringPlay(page);

    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByRole('button', { name: 'Stay' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByRole('listitem')).toHaveCount(1);
});

test('Leave reaches the library directly after an invitation during play', async ({ page }) => {
    await setup(page);
    await page.getByRole('button', { name: /Start game/ }).click();
    await inviteDuringPlay(page);

    await page.getByRole('button', { name: 'Game library' }).click();
    await page.getByRole('button', { name: 'Leave', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
});

test('an invitation during a resignation prompt keeps it dismissible with one Back', async ({ page }) => {
    await setup(page);
    await page.getByRole('button', { name: /Start game/ }).click();
    const resign = page.getByRole('button', { name: 'Resign', exact: true });
    await resign.click();
    await inviteDuringPlay(page);
    await page.goForward();
    await expect(page.getByRole('button', { name: 'Confirm resignation' })).toBeVisible();

    await page.goBack();
    await expect(resign).toBeFocused();
    await expect(page.getByRole('dialog')).toBeHidden();
});

test('an invitation during a leave prompt preserves its library destination', async ({ page }) => {
    await setup(page);
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.getByRole('button', { name: 'Game library' }).click();
    await inviteDuringPlay(page);

    await page.getByRole('button', { name: 'Leave', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
});

test('Leave reaches the library after a malformed alert during play', async ({ page }) => {
    await setup(page);
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.evaluate(() => {
        location.hash = '#courtAlert=%7B';
    });
    await expect(page).toHaveURL('/');
    await page.getByRole('button', { name: 'Game library' }).click();
    await page.getByRole('button', { name: 'Leave', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
});

test('Stay preserves play after an unrecognized fragment', async ({ page }) => {
    await setup(page);
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.getByRole('button', { name: /^Column 1 / }).click();
    await page.evaluate(() => {
        location.hash = '#unrecognized';
    });
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByRole('button', { name: 'Stay' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByRole('listitem')).toHaveCount(1);
});

test('a valid alert remains available without interrupting play or Back', async ({ page }) => {
    await setup(page);
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.evaluate(() => {
        const alert = {
            type: 'rallar-court-ready',
            lobby: { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'party' },
            tag: crypto.randomUUID().replaceAll('-', ''),
            offerRevision: 1
        };
        location.hash = new URLSearchParams({ courtAlert: JSON.stringify(alert) }).toString();
        // A busy page lets a return to the match overtake hashchange, which reads the alert from the address.
        const busyUntil = performance.now() + 100;
        while (performance.now() < busyUntil);
    });
    await expect(page.getByRole('button', { name: /Open table alert/ })).toBeVisible();
    await expect(page).toHaveURL('/');
    await page.goBack();
    await expect(page.getByRole('button', { name: 'Stay' })).toBeFocused();
});

for (const moment of ['popstate', 'hashchange']) {
    test(`Leave settles on setup when chosen at ${moment} of an arriving fragment`, async ({ page }) => {
        await setup(page);
        await page.getByRole('button', { name: /Start game/ }).click();
        await page.getByRole('button', { name: 'Back', exact: true }).click();
        const leave = page.getByRole('button', { name: 'Leave', exact: true });
        await leave.evaluate((button: HTMLButtonElement, moment) => {
            addEventListener(moment, () => button.click(), { once: true });
            location.hash = '#unrecognized';
        }, moment);

        await expect(page.getByLabel('Player 1')).toHaveValue('Ari');
        const laterMoves = await page.evaluate(async () => {
            let moves = 0;
            addEventListener('popstate', () => moves++);
            await new Promise((resolve) => setTimeout(resolve, 500));
            return moves;
        });
        expect(laterMoves).toBe(0);
        await expect(page.getByLabel('Player 1')).toBeVisible();
    });
}

for (const control of ['Back', 'Game library']) {
    test(`Leave stays available when ${control} opens the prompt over an arriving fragment`, async ({ page }) => {
        await setup(page);
        await page.getByRole('button', { name: /Start game/ }).click();
        await page.getByRole('button', { name: control, exact: true }).evaluate((button: HTMLButtonElement) => {
            function leave() {
                const buttons = Array.from(document.querySelectorAll('button'));
                buttons.find((button) => button.textContent === 'Leave')!.click();
            }
            // The page starts its return to the match between these two hashchange listeners.
            addEventListener('hashchange', () => button.click(), { once: true });
            addEventListener('popstate', () => addEventListener('hashchange', leave, { once: true }), { once: true });
            location.hash = '#unrecognized';
        });

        await expect(page.getByRole('dialog')).toBeHidden();
        await expect(page.getByRole('button', { name: 'Resign', exact: true })).toBeHidden();
    });
}

test('Forward to a fragment from the opening address returns to the match', async ({ page }) => {
    await page.goto('/previous');
    await page.goto('/#foo');
    await page.getByRole('button', { name: /Four in a Row/ }).click();
    await setup(page);
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.evaluate(() => {
        location.hash = '#other';
        location.hash = '#foo';
    });
    const readScreen = () => page.evaluate(() => history.state?.tableLocal?.screen);
    await expect.poll(readScreen).toBe('playing');
    await page.evaluate(() => {
        history.go(2);
        return new Promise<void>((resolve) => addEventListener('popstate', () => resolve(), { once: true }));
    });
    await expect.poll(readScreen).toBe('playing');
});
