import { expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

import { button } from './studio-controls.ts';

export interface Player {
    readonly page: Page;
    readonly username: string;
    readonly password: string;
}

export async function startPlayer(
    page: Page,
    { address = '/#studio', loadedWithinMs }: { readonly address?: string; readonly loadedWithinMs?: number; } = {}
): Promise<Player> {
    await page.goto(address);
    await expect(button(page, 'Draw mine')).toBeVisible({ timeout: loadedWithinMs });
    return { page, username: 'fjord' + randomUUID().slice(0, 12), password: randomUUID() };
}

interface RoomEntryOptions {
    readonly register?: boolean;
    readonly preset?: string;
    readonly previewHost?: boolean;
    readonly adventure?: string;
    /** Absent, the limit of the suite's configuration. */
    readonly openedWithinMs?: number;
}

export async function together(
    player: Player,
    code: string,
    { register = true, preset = 'Build together', previewHost = false, adventure = '', openedWithinMs }:
        RoomEntryOptions = {}
) {
    const { page } = player;
    await button(page, 'Worlds').click();
    await page.getByRole('dialog', { name: 'Local worlds' }).getByRole('button', { name: 'Together', exact: true })
        .click();
    if (previewHost) {
        await button(page, 'Host').click();
        await page.getByLabel('Invitation preset').selectOption('Build together');
        await button(page, 'Back').click();
    }
    await button(page, code ? 'Join' : 'Host').click();
    await page.getByLabel(register ? 'Create account' : 'I have an account').check();
    await page.getByLabel('Username').fill(player.username);
    await page.getByLabel('Password').fill(player.password);
    const invitation = page.getByLabel('Invitation preset');
    if (adventure) {
        await expect(page.getByLabel('Adventure preview')).toContainText(adventure);
    }
    if (code) {
        await page.getByLabel('Room code').fill(code);
        await expect(invitation).toHaveCount(0);
    }
    else if (preset !== 'Default') {
        await expect(invitation).toHaveValue('View only', { timeout: 3000 });
        await invitation.selectOption(preset);
        await page.getByLabel('Include my drawing canvas').check();
    }
    await button(page, code ? 'Join room' : 'Share copy').click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: openedWithinMs });
}

export async function share(host: Player, preset = 'Build together', adventure = '') {
    await together(host, '', { preset, adventure });
    return readRoomCode(host.page);
}

/** From the page of a host who is alone in the room. */
export async function readRoomCode(host: Page) {
    await button(host, 'Host · 1').click();
    const code = await host.getByLabel('Room code').inputValue();
    expect(code).not.toHaveLength(0);
    await host.keyboard.press('Escape');
    return code;
}

export async function leave(page: Page) {
    await button(page, 'Worlds').click();
    await button(page, 'Leave room').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await expect(page.getByText(/Server sign-out could not be confirmed/)).toHaveCount(0);
}
