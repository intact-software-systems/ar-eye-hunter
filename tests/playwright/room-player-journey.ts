import { expect, type Locator, type Page } from '@playwright/test';

export async function signInRoomPlayer(page: Page, username: string, game: 'arena' | 'relic'): Promise<void> {
    await page.goto(game === 'arena' ? 'http://127.0.0.1:5186' : 'http://127.0.0.1:5175');
    if (game === 'arena') {
        await openArenaOperations(page);
    }
    await page.getByLabel('Username', { exact: true }).fill(username);
    await page.getByLabel('Password', { exact: true }).fill('secret');
    await page.getByRole('button', { name: game === 'arena' ? 'Enter Arena' : 'Enter', exact: true }).click();
}

export async function playTogetherInRoom(host: Page, guest: Page, game: 'arena' | 'relic'): Promise<void> {
    await prepareRoomPlayers(host, guest, game);
    await startAndVerifyRoomPlay(host, guest, game);
}

export async function prepareRoomPlayers(host: Page, guest: Page, game: 'arena' | 'relic'): Promise<void> {
    if (game === 'arena') {
        await appointArenaDirector(host);
    }
    else {
        await expect(host.locator('.lobby-party-row')).toHaveCount(0);
        await expect(guest.locator('.lobby-party-row')).toHaveCount(0);
        await joinRelicHuntersWithKeeper(host, guest);
    }
}

/**
 * Joins two hunters to an empty Relic expedition roster so that `keeper` leads it.
 * The server makes the first admitted hunter Keeper, and only the Keeper sees the start control.
 * A click only sends the join, so the second hunter joins once the first is shown as Keeper.
 */
export async function joinRelicHuntersWithKeeper(keeper: Page, hunter: Page): Promise<void> {
    await keeper.getByRole('button', { name: /Join as/ }).click();
    await expect(keeper.locator('.lobby-party-row.local .lobby-role-badge')).toHaveText('KEEPER');
    await hunter.getByRole('button', { name: /Join as/ }).click();
    await expect(keeper.locator('.lobby-party-row')).toHaveCount(2);
}

/**
 * Settles on this page directing a fresh arena: its "1m" control is enabled.
 * The page's own automatic appointment can land between any enabled check and a click, and a click
 * on a button that has since been disabled waits for the whole test timeout. Each pass therefore
 * clicks "Appoint this SPA" only while the page shows it enabled (not director, no attempt pending),
 * bounds that click, and retries until the start control settles enabled. A page does not appoint
 * over another player's live director, so a room that player entered first needs this click. The
 * click waits for animation frames, and the owner's software-rendered page drew one about every
 * 300 ms when measured, on main as well, so the bound leaves room for several.
 */
export async function appointArenaDirector(scope: Page | Locator): Promise<void> {
    const appoint = scope.getByRole('button', { name: 'Appoint this SPA', exact: true });
    const start = scope.getByRole('button', { name: '1m', exact: true });
    await expect(async () => {
        if (await appoint.isEnabled()) {
            await appoint.click({ timeout: 5000 });
        }
        await expect(start).toBeEnabled({ timeout: 1000 });
    }).toPass({ timeout: 30000 });
}

export async function startAndVerifyRoomPlay(host: Page, guest: Page, game: 'arena' | 'relic'): Promise<void> {
    if (game === 'arena') {
        await host.getByRole('button', { name: '1m', exact: true }).click();
        await expect(guest.locator('.match-panel strong')).toHaveText(/^[01]:\d{2}$/);
        const hostCanvas = host.getByLabel('AR Eye Hunter gameplay canvas');
        const guestCanvas = guest.getByLabel('AR Eye Hunter gameplay canvas');
        await expect(hostCanvas).toHaveAttribute('data-arena-match-id', /^match:/);
        await expect(guestCanvas).toHaveAttribute(
            'data-arena-match-id',
            await hostCanvas.getAttribute('data-arena-match-id') ?? ''
        );
    }
    else {
        await host.locator('.lobby-begin-btn').click();
        await expect(guest.getByRole('button', { name: 'Submit Plan' })).toBeEnabled();
        await host.getByRole('button', { name: 'Submit Plan' }).click();
        await guest.getByRole('button', { name: 'Submit Plan' }).click();
        for (const hunter of [host, guest]) {
            await expect(hunter.locator('.turn-plan-status .panel-label')).toHaveText('Round 2', { timeout: 30000 });
        }
    }
}

/**
 * Clicks the arena as a player, which locks the pointer, and then releases it. Playwright's headless shell generates
 * pointer moves for as long as the lock lasts, also after a synthetic Escape, and can take seconds to draw each frame,
 * so what the click did would show too late for the checks that follow.
 */
export async function clickArenaCanvas(canvas: Locator, position?: { x: number; y: number; }): Promise<void> {
    await canvas.click({ position });
    await expect.poll(() => canvas.evaluate((element) => document.pointerLockElement === element)).toBe(true);
    await canvas.page().evaluate(() => document.exitPointerLock());
}

export function toGroupId(link: string): string {
    const id = new URLSearchParams(new URL(link).hash.slice('#rallar-room?'.length)).get('groupId');
    if (!id) {
        throw new Error('Room sharing did not expose a group identity');
    }
    return id;
}

export async function openArenaOperations(page: Page): Promise<void> {
    const panel = page.getByRole('region', { name: 'Arena operations', exact: true });
    const button = page.getByRole('button', { name: 'Ops', exact: true });
    await expect(panel.or(button).first()).toBeVisible({ timeout: 30000 });
    // A translated mobile drawer is still DOM-visible; use its explicit expanded state.
    if (await button.isVisible() && await button.getAttribute('aria-expanded') === 'false') {
        await button.click();
    }
    await expect(panel).toBeVisible();
}
