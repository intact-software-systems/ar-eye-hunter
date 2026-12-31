import { expect, test } from '@playwright/test';
import { register } from './players.ts';

test('A phone player can pin a game and return to the last setup without an account', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    const requests: string[] = [];
    page.on('request', (request) => requests.push(new URL(request.url()).pathname));
    await page.goto('/');
    const scan = page.getByRole('button', { name: 'Scan QR code' });
    await expect(scan).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(scan).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Join with code' })).toBeFocused();
    const favorite = page.getByRole('checkbox', { name: 'Favorite Ludo' });
    await favorite.check();
    await page.getByRole('button', { name: /Mancala/ }).click();
    await page.getByRole('button', { name: 'Easy' }).click();
    await page.getByRole('button', { name: 'Amber' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await expect(page.getByText('Your turn', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Resign' }).click();
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
    await expect(page.getByText('You lost')).toBeVisible();
    await page.reload();
    await expect(favorite).toBeChecked();
    const recent = page.getByRole('region', { name: 'Play again' });
    await recent.getByRole('link', { name: 'Mancala' }).press('Enter');
    await expect(page.getByRole('button', { name: 'Amber' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Easy' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: /Start game/ }).click();
    await expect(page.getByText('Your turn', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Game library' }).click();
    await expect(recent.getByRole('link')).toHaveCount(1);
    await page.getByRole('button', { name: 'Clear recents' }).click();
    await expect(recent).toBeHidden();
    await favorite.uncheck();
    await expect(page.getByRole('region', { name: 'Favorites' })).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    expect(
        requests.filter((path) =>
            path.startsWith('/api/') || path.endsWith('/rallar.ts') || path.includes('qr-scanner')
        )
    ).toEqual([]);
});

test('Opening setup never records a play and storage denial still allows in-memory favorites', async ({ page }) => {
    await page.addInitScript(() =>
        Object.defineProperty(window, 'indexedDB', {
            get() {
                throw new Error('Unavailable');
            }
        })
    );
    await page.goto('/');
    const favorite = page.getByRole('checkbox', { name: 'Favorite Ludo' });
    await favorite.check();
    await page.getByRole('link', { name: 'Ludo' }).click();
    await page.getByRole('button', { name: /Game library/ }).click();
    await expect(favorite).toBeChecked();
    await expect(page.getByRole('region', { name: 'Play again' })).toBeHidden();
});

test('Signed-in favorites stay separate from other accounts and anonymous play', async ({ page }) => {
    await page.goto('/');
    const favorite = page.getByRole('checkbox', { name: 'Favorite Ludo' });
    await favorite.check();
    const join = page.getByRole('button', { name: 'Join with code' });
    await join.click();
    await register(page);
    const leave = page.getByRole('button', { name: /Game library/ });
    await leave.click();
    await expect(favorite).toBeEnabled();
    await expect(favorite).not.toBeChecked();
    const mancala = page.getByRole('checkbox', { name: 'Favorite Mancala' });
    await mancala.check();
    await expect(page.getByRole('link', { name: 'Mancala' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'All games' })).toHaveAttribute('aria-busy', 'false');
    await page.reload();
    await expect(mancala).toBeEnabled();
    await expect(mancala).toBeChecked();
    await join.click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByLabel('Username')).toBeVisible();
    await leave.click();
    await expect(mancala).not.toBeChecked();
    await expect(favorite).toBeChecked();
    await join.click();
    await register(page);
    await leave.click();
    await expect(page.getByRole('region', { name: 'Favorites' })).toBeHidden();
});

test('A direct invitation can be opened while local hydration is stalled', async ({ page }) => {
    await page.addInitScript(() => {
        const open = indexedDB.open.bind(indexedDB);
        Object.defineProperty(indexedDB, 'open', {
            value(name: string, version?: number) {
                if (name !== 'rallar-custom-data') {
                    return open(name, version);
                }
                document.documentElement.dataset.stalled = 'true';
                return new EventTarget();
            }
        });
    });
    await page.goto(
        '/?game=checkers#rallar-room?applicationId=rallar-table&workspaceId=default&groupId=abc&participation=player'
    );
    await expect(page.locator('html')).toHaveAttribute('data-stalled', 'true');
    await expect(page.getByText('Invitation to Checkers')).toBeVisible();
    await expect(page.getByLabel('Username')).toBeVisible();
});

test.describe('Touch return', () => {
    test.use({ hasTouch: true, viewport: { width: 700, height: 320 } });
    test('A landscape rematch updates the seat and shares one shortcut with its favorite', async ({ page }) => {
        await page.goto('/');
        await page.getByRole('checkbox', { name: 'Favorite Mancala' }).tap();
        await page.getByRole('link', { name: 'Mancala' }).tap();
        await page.getByRole('button', { name: /Start game/ }).tap();
        await page.getByRole('group', { name: 'Mancala board' }).locator('button:enabled').first().tap();
        await page.getByRole('button', { name: 'Resign' }).tap();
        await page.getByRole('button', { name: 'Confirm resignation' }).tap();
        await page.getByRole('button', { name: 'Rematch' }).tap();
        await expect(page.getByText('Your turn', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Game library' }).tap();
        const shortcut = page.getByRole('link', { name: 'Mancala' });
        await expect(shortcut).toHaveCount(1);
        await shortcut.tap();
        await expect(page.getByRole('button', { name: 'Amber' })).toHaveAttribute('aria-pressed', 'true');
        await page.getByRole('button', { name: /Game library/ }).tap();
        await page.setViewportSize({ width: 1440, height: 900 });
        await shortcut.tap();
        await expect(page.getByRole('button', { name: 'Amber' })).toHaveAttribute('aria-pressed', 'true');
    });
});

test('A restored setup follows account changes across tabs without transferring choices', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Join with code' }).click();
    await register(page);
    const leave = page.getByRole('button', { name: /Game library/ });
    await leave.click();
    await page.getByRole('button', { name: /Mancala/ }).click();
    const easy = page.getByRole('button', { name: 'Easy' });
    const medium = page.getByRole('button', { name: 'Medium' });
    const start = page.getByRole('button', { name: /Start game/ });
    await easy.click();
    await start.click();
    const pit = page.getByRole('group', { name: 'Mancala board' }).locator('button:enabled').first();
    await pit.click();
    await expect(page.getByRole('listitem').first()).toBeVisible();
    await leave.click();
    const shortcut = page.getByRole('link', { name: 'Mancala' });
    await shortcut.click();
    await expect(easy).toHaveAttribute('aria-pressed', 'true');
    const other = await page.context().newPage();
    await other.goto('/');
    await other.getByRole('button', { name: 'Join with code' }).click();
    await other.getByRole('button', { name: 'Sign out' }).click();
    await register(other);
    await other.close();
    await expect(medium).toHaveAttribute('aria-pressed', 'true');
    await start.click();
    await pit.click();
    await expect(page.getByRole('listitem').first()).toBeVisible();
    await leave.click();
    await expect(shortcut).toBeVisible();
    await page.reload();
    await shortcut.click();
    await expect(medium).toHaveAttribute('aria-pressed', 'true');
});

test('An account switch leaves an active local game with its original player', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Mancala/ }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const board = page.getByRole('group', { name: 'Mancala board' });
    await expect(board).toBeVisible();
    const other = await page.context().newPage();
    await other.goto('/');
    await other.getByRole('button', { name: 'Join with code' }).click();
    await register(other);
    await other.close();
    await expect(board).toBeVisible({ timeout: 1500 });
    await board.locator('button:enabled').first().click();
    await expect(page.getByRole('listitem').first()).toBeVisible();
    await page.getByRole('button', { name: 'Game library' }).click();
    await expect(page.getByRole('region', { name: 'All games' })).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByRole('region', { name: 'Play again' })).toBeHidden();
});
