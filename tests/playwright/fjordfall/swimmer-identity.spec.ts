import {
    expect,
    test,
    type Page
} from '@playwright/test';

import type { WorldObject } from '../../../apps/fjordfall/src/world/fjord-world.ts';
import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

function heading(fish: WorldObject) {
    return fish.turns * Math.PI / 2 + (fish.headingOffset ?? 0);
}

async function resumeFromHome(page: Page) {
    await button(page, 'Home screen').click();
    await button(page, 'Continue').click();
}

async function expectFollowing(page: Page, fish: string) {
    await expect(button(page, 'Feed fish')).toBeVisible();
    await picture(page, 'follow');
    await button(page, 'Map').click();
    const map = page.getByRole('dialog', { name: 'Exploration map' });
    await map.getByLabel('Landmark').selectOption({ label: fish });
    const position = /You · (-?\d+, -?\d+) ·/.exec(await map.innerText());
    expect(position).toBeTruthy();
    await expect(map.getByText(fish + ' · ' + position![1], { exact: true })).toBeVisible();
    await button(page, 'Back').click();
}

for (const [action, chosen] of [['Watch', 'Guppy'], ['Edit', 'Guppy'], ['Watch', 'Minnow']]) {
    test(action + ' ' + chosen + ' keeps that swimmer for play and editing', async ({ page }) => {
        await page.goto('/');
        const name = page.getByLabel('Object name');
        for (const fish of ['Guppy', 'Minnow']) {
            await button(page, fish === 'Guppy' ? 'Start drawing' : 'Draw').click();
            await button(page, 'Ideas').click();
            await button(page, 'Use starter').click();
            await button(page, 'Make 3D').click();
            await name.fill(fish);
            await name.press('Enter');
            await button(page, 'Play in world').click();
            // The first two spots share Guppy's lagoon. Leave room to roam before saving a turn.
            const release = fish === 'Guppy'
                ? ['Swim', 'Choose world', 'Archipelago', 'Keep here']
                : ['Swim', 'Choose world', 'This world · Archipelago', 'Next spot', 'Next spot', 'Keep here'];
            for (const choice of release) {
                await button(page, choice).click();
            }
            await expect(button(page, 'Dive')).toBeVisible();
        }
        await button(page, 'Edit world').click();
        const { world: before } = await worldFile(page);
        const [guppy, minnow] = before.objects;
        expect(Math.hypot(guppy.x - minnow.x, guppy.z - minnow.z)).toBeGreaterThan(10);
        await button(page, 'Close').click();
        await button(page, 'Home screen').click();
        await button(page, 'My library').click();
        const card = page.getByRole('article').filter({
            has: page.getByText(chosen, { exact: true })
        });
        await card.getByRole('button', { name: action + ' in Archipelago' }).click();
        if (action === 'Edit') {
            await expect(name).toHaveValue('Guppy');
            await button(page, 'Apply changes').click();
            await button(page, 'Enter world').click();
        }
        if (action === 'Watch') {
            await resumeFromHome(page);
        }
        await button(page, 'Follow fish').click();
        await expectFollowing(page, chosen);
        await resumeFromHome(page);
        await expectFollowing(page, chosen);
        await button(page, 'Become fish').click();
        await expect(button(page, 'Dive')).toBeVisible();
        if (action === 'Watch') {
            await resumeFromHome(page);
            await expect(button(page, 'Dive')).toBeVisible();
        }
        await page.keyboard.press('a', { delay: 350 });
        await button(page, 'Keep here').click();
        await expect(page.getByText(chosen + ' lives here · Saved')).toBeVisible();
        await button(page, 'Keep playing').click();
        await button(page, 'Return to shore').click();
        await button(page, 'Edit fish').click();
        const { world } = await worldFile(page);
        const original = before.objects.find((fish) => fish.name === chosen)!;
        const target = world.objects.find((fish) => fish.id === original.id)!;
        expect(target.name).toBe(chosen);
        expect(heading(target)).not.toBeCloseTo(heading(original));
        expect(target.swim?.homeDepth).toBeGreaterThan(0);
        expect(world.objects.filter((fish) => fish.id !== original.id)).toEqual(
            before.objects.filter((fish) => fish.id !== original.id)
        );
        await button(page, 'Close').click();
        await expect(name).toHaveValue(chosen);
        await button(page, 'Apply changes').click();
        await button(page, 'Resume play').click();
        await button(page, 'Follow fish').click();
        await expectFollowing(page, chosen);
    });
}
