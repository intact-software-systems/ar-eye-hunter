import { randomUUID } from 'node:crypto';

import {
    expect,
    type Page
} from '@playwright/test';
import jsQR from 'jsqr';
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

const turns =
    'c3-d4 f6-e5 d4-f6 e7-g5 g3-h4 d8-e7 h4-f6-d8 g7-f6 b2-c3 d6-e5 a3-b4 e5-f4 e3-g5-e7 f8-d6 b4-a5 d6-e5 c1-b2 b6-c5 d8-b6-d4-f6 h6-g5 f6-h4 h8-g7 c3-d4 a7-b6 a5-c7 b8-d6 d2-c3 d6-e5 d4-f6-h8';

/** Every turn of a game of checkers that Red, who opens it, wins by capture: the squares each turn passes. */
export const wonCheckersGame: readonly string[][] = turns.split(' ').map((turn) => turn.split('-'));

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
    readonly path?: string;
    readonly count?: number;
    /** Absent, the limit of the suite's configuration. */
    readonly shownWithinMs?: number;
}

export async function createInvitation(
    host: Page,
    title: RegExp,
    { path = '/', count = 2, shownWithinMs }: InvitationOptions = {}
): Promise<Invitation> {
    await host.goto(path);
    await host.getByRole('button', { name: title }).click();
    await host.getByRole('button', { name: 'Friend' }).click();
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
    const { link, code } = await createInvitation(host, title);
    // The room keeps a game of Checkers, which starts by itself once both players are there.
    const isKept = title === checkersTitle;
    if (!isKept) {
        await host.getByRole('button', { name: 'Ready' }).click();
    }
    await guest.goto(link);
    await register(guest);
    const address = new URL(guest.url());
    expect(address.hash === '' && address.search === '', 'The address bar is clear of invitation details').toBe(true);
    expect(await guest.getByLabel('Table link').inputValue() === link).toBe(true);
    const trust = isKept ? /Your game is kept for both of you/ : /host.*cheat/i;
    await expect.soft(guest.getByText(trust)).toBeVisible({ timeout: 1000 });
    const join = guest.getByRole('button', { name: 'Join table' });
    await guest.getByLabel('Join code').fill('wrongcode');
    await join.click();
    await expect(guest.getByRole('alert')).toBeVisible();
    await guest.getByLabel('Join code').fill(code);
    await join.click();
    if (!isKept) {
        await expect(guest.getByRole('button', { name: 'Ready' })).toBeEnabled();
        await expect.soft(guest.getByRole('heading', { name: title })).toBeVisible({ timeout: 1000 });
        await expect.soft(guest.getByText('How to play')).toBeVisible({ timeout: 1000 });
        await guest.getByRole('button', { name: 'Ready' }).click();
    }
    await expect(host.getByText(/^(Your turn|Friend’s turn)$/)).toBeVisible({ timeout: 20000 });
    return { link, code };
}

export async function reconnect(page: Page) {
    await page.context().setOffline(true);
    await expect(page.getByText(/Reconnecting/).first()).toBeVisible();
    await page.context().setOffline(false);
}

/** Without accounts: a guest hosts the table and another one takes the seat. */
export async function openPrivateLobby(host: Page, title: RegExp, count = 2) {
    await host.goto('/');
    await host.getByRole('button', { name: title }).click();
    await host.getByRole('button', { name: 'Friend' }).click();
    if (count > 2) {
        await host.getByRole('button', { name: count + ' players' }).click();
    }
    await host.getByRole('button', { name: 'Host private table' }).click();
    await host.getByText('Invite players').click({ timeout: 30000 });
    return host.getByLabel('Private link').inputValue();
}

export async function takePrivateSeat(guest: Page, invitation: string, open = 1) {
    await guest.goto(invitation);
    await expect(guest.getByText('Open seats: ' + open)).toBeVisible({ timeout: 15000 });
    await guest.getByRole('button', { name: 'Join private table' }).click();
    await expect(guest.getByRole('button', { name: 'Ready' })).toBeEnabled({ timeout: 30000 });
}

/** Ends a game that the room keeps, for both players. */
export async function endGame(page: Page) {
    await page.getByRole('button', { name: 'End game' }).click();
    await page.getByRole('button', { name: 'End for both' }).click();
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible({ timeout: 30000 });
}
