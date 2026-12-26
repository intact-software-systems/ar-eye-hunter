import { expect, type Page } from '@playwright/test';

import type { Vec3Tuple } from '../../../packages/ar-eye-hunter/arena-contracts.ts';
import { FALLBACK_ARENA_LAYOUT } from '../../../packages/ar-eye-hunter/arena-layout.ts';

const { halfSize, pickupAnchors, spawnPoints } = FALLBACK_ARENA_LAYOUT;
const [spawnX] = spawnPoints[0];
/** The wall stops a player who walks straight back from the first spawn point on this place, at any frame rate. */
const PICKUP_PLACE: Vec3Tuple = [spawnX, 1.05, -halfSize];
const BUILT_PICKUP_ANCHOR = /(id:[`"']pickup-[\w-]+[`"'],position:)\[[^\]]*\]/g;

/**
 * Loads the arena on `page` with a layout whose pickups all drop at the wall behind the first spawn point. When and
 * which weapons drop, and all other rules, stay the game's own. It changes the built page, so it needs the preview
 * build and must run before the page loads the app.
 */
export async function dropPickupsBehindFirstSpawn(page: Page): Promise<void> {
    await page.route('**/assets/app-*.js', async (route) => {
        const response = await route.fetch();
        const source = await response.text();
        expect(source.match(BUILT_PICKUP_ANCHOR), 'the built page holds every pickup place of the layout')
            .toHaveLength(pickupAnchors.length);
        await route.fulfill({
            response,
            body: source.replace(BUILT_PICKUP_ANCHOR, `$1${JSON.stringify(PICKUP_PLACE)}`)
        });
    });
}
