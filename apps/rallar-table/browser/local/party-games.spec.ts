import {
    expect,
    test,
    type Page
} from '@playwright/test';

test.beforeEach(async ({ page }) => {
    await page.route((url) => url.pathname.startsWith('/api/'), (route) => route.abort());
    await page.routeWebSocket(/.*/, () => {});
    await page.goto('/');
});

async function chooseSameScreen(page: Page, title: RegExp) {
    await page.getByRole('button', { name: title }).click();
    const share = page.getByRole('button', { name: 'Same Screen', exact: true });
    await expect(share).toBeVisible();
    await share.click();
}

for (const count of [2, 3, 4, 6]) {
    test('Chinese Checkers passes a complete chain among ' + count + ' players', async ({ page }) => {
        await chooseSameScreen(page, /Chinese Checkers/);
        await expect(page.getByRole('button', { name: '5 players' })).toHaveCount(0);
        await page.getByRole('button', { name: count + ' players' }).click();
        await expect(page.getByRole('textbox')).toHaveCount(count);
        await page.getByRole('button', { name: /Start game/ }).click();
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await button('Select N1').click();
        await expect(button('Couch')).toBeDisabled();
        await button('Select N1').click();
        await expect(button('Couch')).toBeEnabled();
        await button('Select N1').click();
        await button('Move to M5').click();
        await button('Couch').click();
        for (let player = 2; player <= count; player++) {
            await expect(page.getByRole('status')).toContainText('Player ' + player + '’s turn');
            await page.getByRole('button', { name: /^Select / }).first().press('Enter');
            await page.getByRole('button', { name: /^Move to / }).first().press('Enter');
        }
        await button('Pass and play').click();
        await button('Ready · Player 1').click();
        await button('Select P1').click();
        await expect(page.getByRole('status')).toContainText('Player 1’s turn');
        await button('Move to L4').click();
        await expect(page.getByRole('listitem').last()).toHaveText('Coral · P1 → L4');
        await expect(button('Coral L4')).toBeDisabled();
        await button('Ready · Player 2').click();
        await expect(page.getByRole('status')).toContainText('Player 2’s turn');
    });
}

for (const size of [9, 13, 19]) {
    test(size + '×' + size + ' Go keeps coordinates through disputed scoring', async ({ page }) => {
        await chooseSameScreen(page, new RegExp(size + '×' + size + ' Go'));
        await page.getByRole('button', { name: /Start game/ }).click();
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        if (size > 9) {
            await button('Zoom in').click();
        }
        await button('A1, empty').click();
        await button('A2, empty').click();
        await button('Couch').click();
        await button('Pass').press('Enter');
        await button('Pass').press('Enter');
        await button('A1, Black').click();
        await expect(page.getByRole('status')).toContainText('Player 2’s turn');
        await page.getByRole('button', { name: /^A1, Black, marked dead/ }).click();
        await button('Agree score').click();
        await button('Resume play').click();
        await expect(page.getByRole('status')).toContainText('Player 2’s turn');
        await expect(button('A1, Black')).toBeDisabled();
        if (size > 9) {
            await button('Zoom out').click();
        }
        await button('Pass and play').click();
        await button('Pass').click();
        await button('Ready · Player 1').click();
        await button('Pass').click();
        await expect(button('Agree score')).toBeDisabled();
        await button('Ready · Player 2').click();
        await button('Agree score').click();
        await button('Ready · Player 1').click();
        await button('Agree score').click();
        await expect(page.getByRole('status')).toContainText('Player 2 won');
        await expect(page.getByRole('status')).toContainText('White by 7.5');
    });
}
