import {
    expect,
    test,
    type Locator
} from '@playwright/test';

test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Four in a Row/ }).click();
    await page.getByRole('button', { name: 'Same Screen' }).click();
    await page.getByLabel('Player 1').fill('Ari');
    await page.getByLabel('Player 2').fill('Bea');
});

// A normal locator click would wait for the modal to disappear.
async function center(control: Locator) {
    await expect(control).toBeVisible();
    return control.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    });
}

test('a board click cannot change who resigns', async ({ page }) => {
    await page.getByRole('button', { name: /Start game/ }).click();
    const column = await center(page.getByRole('button', { name: /^Column 1 / }));
    await page.getByRole('button', { name: 'Resign', exact: true }).click();
    await page.mouse.click(column.x, column.y);
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
    await expect(page.getByRole('status')).toContainText('Bea won');
    await expect(page.getByText('No moves yet')).toBeVisible();
});

test('Library cannot open a second prompt during resignation', async ({ page }) => {
    await page.getByRole('button', { name: /Start game/ }).click();
    const library = page.getByRole('button', { name: 'Game library' });
    const target = await center(library);
    const resign = page.getByRole('button', { name: 'Resign', exact: true });
    await resign.click();
    await page.mouse.click(target.x, target.y);
    await expect(page.getByRole('button', { name: 'Stay' })).toHaveCount(0);
    await page.goBack();
    await expect(resign).toBeFocused();
    await library.click();
    await page.getByRole('button', { name: 'Leave', exact: true }).click();
    await expect(page.getByRole('button', { name: /Four in a Row/ })).toBeFocused();
});

test('resignation focuses Cancel and Escape restores the turn', async ({ page }) => {
    await page.getByRole('button', { name: /Start game/ }).click();
    const resign = page.getByRole('button', { name: 'Resign', exact: true });
    await resign.click();
    const prompt = page.getByRole('dialog', { name: /Resign/ });
    await expect(prompt.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(resign).toBeFocused();
    await expect(page.getByRole('status')).toContainText('Ari’s turn');
});

test('Forward cannot reopen a cancelled resignation during the next handoff', async ({ page }) => {
    await page.getByRole('button', { name: 'Pass and play' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const resign = page.getByRole('button', { name: 'Resign', exact: true });
    await resign.click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(resign).toBeFocused();
    await page.getByRole('button', { name: /^Column 1 / }).click();
    const ready = page.getByRole('button', { name: /Ready.*Bea/ });
    await expect(ready).toBeVisible();

    await page.goForward();
    await ready.click();
    await expect(page.getByRole('status')).toContainText('Bea’s turn');
    await expect(page.getByRole('listitem')).toHaveCount(1);
});
