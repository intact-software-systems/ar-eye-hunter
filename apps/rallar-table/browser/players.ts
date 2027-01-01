import {
    expect,
    type Page
} from '@playwright/test';
import jsQR from 'jsqr';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';

import type { Invitation } from '../src/table-room.ts';

export const checkersTitle = /(?<!Chinese )Checkers\b/;

export async function register(page: Page, signedInWithinMs = 15_000) {
    const username = page.getByLabel('Username');
    await username.waitFor({ state: 'attached', timeout: 30000 });
    // An address with an invitation code opens the account form by itself.
    if (!await username.isVisible()) {
        await page.getByText('Use a Rallar account', { exact: true }).click();
    }
    await username.fill('table' + randomUUID().replaceAll('-', '').slice(0, 12));
    await page.getByLabel('Password').fill(randomUUID() + 'Ab7!');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText(/Signed in as/)).toBeVisible({ timeout: signedInWithinMs });
}

export async function play(page: Page, path: string[]) {
    await expect(page.getByText('Your turn', { exact: true })).toBeVisible({ timeout: 15000 });
    for (const square of path) {
        await clickSquare(page, square);
    }
}

export async function clickSquare(page: Page, square: string) {
    await page.getByRole('button', { name: new RegExp('^' + square + ' ') }).click();
}

export async function readBoard(page: Page, name = 'Checkers board', cellCount = 64) {
    const squares = page.getByRole('group', { name }).getByRole('button');
    await expect(squares).toHaveCount(cellCount);
    return squares.evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute('aria-label')?.replace(/ available$/, '')).sort()
    );
}

interface InvitationOptions {
    readonly referee?: 'host';
    readonly path?: string;
    readonly count?: number;
    /** Absent, the limit of the suite's configuration. */
    readonly shownWithinMs?: number;
}

export async function createInvitation(
    host: Page,
    title: RegExp,
    { path = '/', count = 2, shownWithinMs, referee }: InvitationOptions = {}
): Promise<Invitation> {
    await host.goto(path);
    await host.getByRole('button', { name: title }).click();
    await host.getByRole('button', { name: 'Friend' }).click();
    if (referee) {
        await host.getByRole('combobox', { name: 'Referee', exact: true }).selectOption(referee);
    }
    await register(host, shownWithinMs);
    await expect(host.getByRole('heading', { name: title })).toBeVisible({ timeout: shownWithinMs });
    if (count > 2) {
        await host.getByRole('button', { name: count + ' players' }).click();
    }
    await host.getByRole('button', { name: 'Create table' }).click();
    await expect(
        host.getByRole('heading', {
            name: count === 2 ? 'Share with one friend' : 'Share with ' + (count - 1) + ' friends'
        })
    ).toBeVisible({ timeout: shownWithinMs });
    const link = await readInvitationQr(host);
    await expect(host.getByLabel('Join code')).toBeHidden();
    await host.getByRole('button', { name: 'Reveal code' }).click();
    const code = await host.getByLabel('Join code').inputValue();
    expect(code.length).toBeGreaterThan(0);
    expect(decodeURIComponent(link).includes(code)).toBe(false);
    return { link, code };
}

export async function readInvitationQr(host: Page): Promise<string> {
    const image = host.getByRole('img', { name: 'Table invitation QR code' });
    await expect(image).toBeVisible();
    // Not a screenshot: in WebKit, Playwright adds a style element for it, which the page headers refuse.
    const picture = await image.evaluate(async (shown: HTMLImageElement) => {
        await shown.decode();
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(shown.clientWidth);
        canvas.height = Math.round(shown.clientHeight);
        canvas.getContext('2d')?.drawImage(shown, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/png').split(',')[1];
    });
    const { data, info } = await sharp(Buffer.from(picture, 'base64')).ensureAlpha().raw().toBuffer({
        resolveWithObject: true
    });
    const decoded = jsQR(new Uint8ClampedArray(data), info.width, info.height);
    if (!decoded) {
        throw new Error('Could not decode the displayed invitation');
    }
    const link = await host.getByLabel('Table link').inputValue();
    expect(decoded.data === link, 'The QR contains the exact invitation link').toBe(true);
    return decoded.data;
}

export async function startTable(host: Page, guest: Page, title = checkersTitle): Promise<Invitation> {
    const { link, code } = await createInvitation(host, title, { referee: 'host' });
    await host.getByRole('button', { name: 'Ready' }).click();
    await guest.goto(link);
    await register(guest);
    const address = new URL(guest.url());
    expect(address.hash === '' && address.search === '', 'The address bar is clear of invitation details').toBe(true);
    expect(await guest.getByLabel('Table link').inputValue() === link).toBe(true);
    const join = guest.getByRole('button', { name: 'Join table' });
    await guest.getByLabel('Join code').fill('wrongcode');
    await join.click();
    await expect(guest.getByRole('alert')).toBeVisible();
    await guest.getByLabel('Join code').fill(code);
    await join.click();
    await expect(guest.getByRole('button', { name: 'Ready' })).toBeEnabled();
    await expect.soft(guest.getByText(/host.*cheat/i)).toBeVisible({ timeout: 1000 });
    await expect.soft(guest.getByRole('heading', { name: title })).toBeVisible({ timeout: 1000 });
    await expect.soft(guest.getByText('How to play')).toBeVisible({ timeout: 1000 });
    await guest.getByRole('button', { name: 'Ready' }).click();
    await expect(host.getByText(/^(Your turn|Friend’s turn)$/)).toBeVisible({ timeout: 20000 });
    return { link, code };
}

export async function reconnect(page: Page) {
    await page.context().setOffline(true);
    await expect(page.getByText(/Reconnecting/).first()).toBeVisible();
    await page.context().setOffline(false);
}
