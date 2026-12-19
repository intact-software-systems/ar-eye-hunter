import { expect, test } from '@playwright/test';

import { approachResident } from './approach-resident.ts';
import {
    button,
    picture,
    worldFile
} from './studio-controls.ts';

const visits = [
    {
        landscape: 'Archipelago',
        resident: 'Skim',
        variation: 'Playful',
        creation: {
            swim: { mode: 'Stay nearby', personality: 'Playful' },
            swimDesign: { fin: { asset: 'striped-fin' } }
        }
    },
    {
        landscape: 'Highlands',
        resident: 'Tumble',
        variation: 'Quick hops',
        creation: {
            speed: 4,
            abilities: { enabled: expect.arrayContaining(['Move']) },
            parts: expect.arrayContaining([
                expect.objectContaining({ clip: expect.objectContaining({ name: 'Walk' }) })
            ])
        }
    },
    {
        landscape: 'Snowlands',
        resident: 'Glim',
        variation: 'Wide glow',
        creation: { behavior: { kind: 'React', effect: 'Light up', range: 6 } }
    },
    {
        landscape: 'Grasslands',
        resident: 'Bramble',
        variation: 'Berry wheels',
        creation: {
            abilities: { enabled: expect.arrayContaining(['Pick up']) },
            travelDesign: { wheels: { tint: 0xff3399 } }
        }
    },
    {
        landscape: 'Sky Islands',
        resident: 'Kite',
        variation: 'Gold wings',
        creation: {
            abilities: { enabled: expect.arrayContaining(['Drive', 'Fly']) },
            travelDesign: { wheels: expect.any(Object), wings: { tint: 0xffbf52 } }
        }
    }
];

for (const { landscape, resident, variation, creation } of visits) {
    test('borrow ' + resident + '’s trick on a new drawing in ' + landscape, async ({ page, hasTouch }) => {
        await page.goto('/');
        await button(page, 'Choose world').click();
        const choice = button(page, landscape);
        await expect(choice).toHaveAccessibleDescription('Meet ' + resident);
        await choice.click();
        await button(page, 'Play menu').click();
        await expect(button(page, 'Hide residents')).toBeVisible();
        await button(page, 'Close').click();
        await approachResident(page, hasTouch, resident);
        await picture(page, resident + '-visit');
        await button(page, 'Draw something new').click();
        const paper = page.getByLabel('New drawing blocks');
        await paper.click();
        if (resident === 'Tumble') {
            const { width, height } = (await paper.boundingBox())!;
            await paper.click({ position: { x: width / 2 + Math.min(width, height) * .35, y: height / 2 } });
        }
        await button(page, 'Try the trick').click();
        await button(page, variation).click();
        await expect(button(page, variation)).toHaveAttribute('aria-pressed', 'true');
        if (resident === 'Tumble') {
            await expect.soft(page.getByText(/path scales with your drawing/i)).toBeVisible();
        }
        await button(page, 'Pause preview').click();
        await expect(button(page, 'Resume preview')).toBeVisible();
        await expect(button(page, 'Keep trick')).toBeInViewport({ ratio: 1 });
        await picture(page, resident + '-preview');
        await button(page, 'Keep trick').click();
        await expect(page.getByText('Saved in My creations')).toBeVisible();

        await button(page, 'Place in this world').click();
        await picture(page, resident + '-placement');
        await button(page, 'Place').click();
        await button(page, 'Resume play').click();
        if (resident === 'Skim') {
            await expect(button(page, 'Follow fish')).toBeVisible();
            const initial = page.viewportSize()!;
            for (const size of [{ width: 768, height: 1024 }, { width: 960, height: 720 }, initial]) {
                await page.setViewportSize(size);
                const menu = (await button(page, 'Play menu').boundingBox())!;
                const follow = (await button(page, 'Follow fish').boundingBox())!;
                expect(
                    menu.x + menu.width <= follow.x || menu.y + menu.height <= follow.y,
                    'Resident and fish controls at ' + size.width
                ).toBe(true);
            }
        }
        await button(page, 'Play menu').click();
        await button(page, 'Hide residents').click();
        await expect(button(page, 'Show residents')).toBeEnabled();
        await button(page, 'Close').click();
        await button(page, 'Edit world').click();
        await expect(button(page, 'Saved')).toBeVisible();
        await page.reload();
        const { world } = await worldFile(page);
        expect(world.terrain?.landscape).toBe(landscape);
        expect(world.objects).toMatchObject([creation]);
        const copy = world.objects[0];
        expect(copy.sketch.grid.filter(Boolean)).toHaveLength(resident === 'Tumble' ? 2 : 1);
        if (resident === 'Tumble') {
            expect(copy.scale).toBeLessThan(1);
            expect(copy.abilities!.route[0].x - copy.x).toBeCloseTo(3 * copy.scale!);
        }
        expect(world.sketch.grid.some(Boolean)).toBe(false);
    });
}

test('cancel a trick, then keep a private draft without placing it', async ({ page, hasTouch }) => {
    await page.goto('/');
    await button(page, 'Choose world').click();
    await button(page, 'Snowlands').click();
    await button(page, 'Play menu').waitFor();
    await approachResident(page, hasTouch, 'Glim');
    await button(page, 'Draw something new').click();
    await page.getByLabel('New drawing blocks').click();
    await button(page, 'Try the trick').click();
    await button(page, 'Wide glow').click();
    await button(page, 'Cancel').click();
    await button(page, 'How did you do that?').click();
    await button(page, 'Draw something new').click();
    await page.getByLabel('New drawing blocks').click();
    await button(page, 'Try the trick').click();
    await expect(button(page, 'Wide glow')).toHaveAttribute('aria-pressed', 'false');
    await button(page, 'Keep trick').click();
    await button(page, 'Back to Glim').click();
    await button(page, 'Edit world').click();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects).toEqual([]);
    expect(world.sketch.grid.some(Boolean)).toBe(false);
    await page.getByText('My library', { exact: true }).click();
    await expect(button(page, 'Place draft copy')).toBeVisible();
});
