import { expect, test, type Page } from '@playwright/test';

import { button, picture, worldFile } from './studio-controls.ts';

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
    await expect(map.getByText(fish + ' · ' + position![1], { exact: true })).toBeVisible({ timeout: 1500 });
    await button(page, 'Back').click();
}

for (const [action, chosen] of [['Visit', 'Guppy'], ['Edit', 'Guppy'], ['Visit', 'Minnow']]) {
    test(action + ' ' + chosen + ' keeps that swimmer for play and editing', async ({ page }) => {
        await page.goto('/');
        const name = page.getByLabel('Object name');
        for (const fish of ['Guppy', 'Minnow']) {
            await button(page, fish === 'Guppy' ? 'Start drawing' : 'Draw').click();
            await button(page, 'Try the trout').click();
            await button(page, 'Make 3D').click();
            await name.fill(fish);
            await name.press('Enter');
            await button(page, 'Bring to life').click();
            await button(page, 'Swim now').click();
            await expect(button(page, 'Dive')).toBeVisible();
        }
        await button(page, 'Edit world').click();
        await button(page, 'Home screen').click();
        await button(page, 'My library').click();
        const card = page.getByRole('article').filter({
            has: page.getByText(chosen, { exact: true })
        });
        await card.getByRole('button', { name: action + ' in Archipelago' }).click();
        if (action === 'Edit') {
            await expect(name).toHaveValue('Guppy');
            await button(page, 'Apply changes').click();
            await button(page, 'Enter world').click({ timeout: 2500 });
        }
        if (action === 'Visit') {
            await resumeFromHome(page);
        }
        await button(page, 'Follow fish').click();
        await expectFollowing(page, chosen);
        await resumeFromHome(page);
        await expectFollowing(page, chosen);
        await button(page, 'Become fish').click();
        await expect(button(page, 'Dive')).toBeVisible();
        if (action === 'Visit') {
            await resumeFromHome(page);
            await expect(button(page, 'Dive')).toBeVisible();
        }
        await page.keyboard.press('a', { delay: 350 });
        await button(page, 'Keep here').click({ timeout: 3000 });
        await expect(page.getByText(/lives here · Saved/)).toBeVisible();
        await button(page, 'Keep playing').click();
        await button(page, 'Return to shore').click();
        await button(page, 'Edit fish').click();
        const { world } = await worldFile(page);
        const [first, second] = world.objects;
        const [target, other] = chosen === 'Minnow' ? [second, first] : [first, second];
        expect(target.headingOffset ?? 0).not.toBeCloseTo(0);
        expect(other.headingOffset ?? 0).toBeCloseTo(0);
        await button(page, 'Close').click();
        await expect(name).toHaveValue(chosen, { timeout: 1800 });
        await button(page, 'Apply changes').click();
        await button(page, 'Resume play').click({ timeout: 2500 });
        await button(page, 'Follow fish').click();
        await expectFollowing(page, chosen);
    });
}
