import { expect, test } from '@playwright/test';

test('keyboard play explains a rejected lead and shows who leads next', async ({ page }) => {
    await page.goto('/?practice');
    const hand = page.getByRole('group', { name: 'Your hand' });
    await expect(hand.getByRole('button')).toHaveCount(13);
    const queen = hand.getByRole('button', { name: 'Queen of spades' });
    await queen.focus();
    await queen.press('Enter');
    await expect(page.getByRole('status')).toContainText('Open with the 2 of clubs');
    const two = hand.getByRole('button', { name: '2 of clubs' });
    await two.press('Space');
    await expect(two).toHaveAttribute('aria-pressed', 'true');
    await queen.press('Enter');
    await expect(page.getByRole('button', { name: 'Play card' })).toBeDisabled();
    await two.press('Space');
    await page.keyboard.press('Shift+Tab');
    const play = page.getByRole('button', { name: 'Play card' });
    await expect(play).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(hand.getByRole('button')).toHaveCount(12);
    await expect(page.getByRole('status')).toContainText('North wins');
    await expect(page.getByRole('group', { name: 'Last trick' })).toContainText('Ace of clubs');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(hand.getByRole('button')).toHaveCount(13);
});

test.describe('phone', () => {
    test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
    test('selects and revises three pass cards before confirmation', async ({ page }) => {
        await page.goto('/?practice');
        await page.getByRole('button', { name: 'Pass left' }).tap();
        const hand = page.getByRole('group', { name: 'Your hand' });
        for (const name of ['Queen of spades', 'Ace of hearts', '2 of clubs', 'Jack of diamonds']) {
            await hand.getByRole('button', { name }).tap();
        }
        await expect(page.getByRole('status')).toContainText('Deselect');
        await hand.getByRole('button', { name: '2 of clubs' }).tap();
        await hand.getByRole('button', { name: 'Jack of diamonds' }).tap();
        await expect(page.getByRole('status')).toContainText('Jack of diamonds');
        await page.getByRole('button', { name: 'Confirm pass' }).tap();
        await expect(page.getByRole('status')).toContainText('Pass confirmed');
        await expect(page.getByRole('status')).not.toContainText('2 of clubs');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    });
});
