import { expect, type Page } from '@playwright/test';

import { toGroupId } from '../room-player-journey.ts';

/** What each player repeats to the room's peers over RTC: the newest snapshot it holds. */
export const RELIC_SNAPSHOT_REPAIR_TYPE = 'relic-hunters.authority.snapshot.v1';

export interface RelicBrowserCredentials {
    readonly username: string;
    readonly password: string;
}

export async function registerRelicHunter(page: Page, role: string): Promise<RelicBrowserCredentials> {
    const suffix = crypto.randomUUID();
    const credentials = { username: `relic-${role}-${suffix}`, password: `relic-test-${suffix}` };
    await page.goto('/');
    await page.getByRole('button', { name: 'Register', exact: true }).click();
    await page.getByLabel('Username', { exact: true }).fill(credentials.username);
    await page.getByLabel('Display name', { exact: true }).fill(role);
    await page.getByLabel('Password', { exact: true }).fill(credentials.password);
    await page.getByRole('button', { name: 'Create Hunter', exact: true }).click();
    await expect(page.getByRole('button', { name: 'New Room', exact: true })).toBeEnabled();
    return credentials;
}

/**
 * Where the page's Babylon scene runs: in its own browser (the room fixture's guests), or in a browser context that
 * already drives a live scene (a second tab of the shared-session specs). A second tab shares the first tab's GPU
 * process, so its context creation and shader work on portable SwiftShader block the tab's main thread for 8–12 s on a
 * developer machine and 20–27 s on a CI runner (measured 2026-11-04 across six commits; the network part of the entry
 * is done in 0.4 s).
 */
export type ExpeditionSceneHost = 'own-browser' | 'shared-context';

const EXPEDITION_SCENE_READY_TIMEOUT_MS: Readonly<Record<ExpeditionSceneHost, number>> = {
    'own-browser': 30_000,
    'shared-context': 60_000
};

export async function waitForExpeditionScene(page: Page, host: ExpeditionSceneHost = 'own-browser'): Promise<void> {
    // A new Babylon context can block browser tasks while portable SwiftShader initializes.
    // Require the actual expedition frame before testing the room's visible participation state.
    await expect(page.locator('canvas.relic-scene[data-scene-runtime="next"]'))
        .toHaveAttribute('data-scene-ready', 'true', { timeout: EXPEDITION_SCENE_READY_TIMEOUT_MS[host] });
}

/** The owner opens an unlisted room and the guest enters it, each under a new account. Neither has joined yet. */
export async function enterUnlistedRoomTogether(owner: Page, guest: Page): Promise<string> {
    await registerRelicHunter(owner, 'owner');
    await owner.getByRole('button', { name: 'New unlisted room', exact: true }).click();
    await waitForExpeditionScene(owner);
    const roomId = toGroupId(await owner.getByLabel('Room link', { exact: true }).inputValue());
    await registerRelicHunter(guest, 'guest');
    await guest.getByLabel('Room reference', { exact: true }).fill(roomId);
    await guest.getByRole('button', { name: 'Enter room', exact: true }).click();
    await waitForExpeditionScene(guest);
    return roomId;
}

/** The hunter joins the expedition its page shows and may command it: until the join has ended, a command is dropped. */
export async function joinExpedition(hunter: Page): Promise<void> {
    await hunter.getByRole('button', { name: /Join as/ }).click();
    await expect(hunter.locator('.lobby-begin-btn')).toBeEnabled();
    await expect(hunter.getByRole('button', { name: 'Leave room', exact: true })).toBeEnabled();
}
