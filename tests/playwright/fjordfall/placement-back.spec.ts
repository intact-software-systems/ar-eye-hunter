import { expect, test, type Page } from '@playwright/test';
import { holdWorldSave } from './hold-world-save.ts';
import { button, picture, worldFile } from './studio-controls.ts';

async function back(page: Page, route: string) {
    if (route === 'Escape') {
        await page.keyboard.press('Escape');
    }
    else if (route === 'Browser Back') {
        await page.goBack();
    }
    else {
        await button(page, route).click();
    }
}

for (const route of ['Escape', 'Browser Back', 'Back one stage']) {
    test(route + ' waits for the copy and skips the finished draft after Place here', async ({ page }) => {
        await page.goto('/#studio');
        for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Choose spot']) {
            await button(page, name).click();
        }
        await expect(button(page, 'Preview')).toBeVisible();
        await page.evaluate(holdWorldSave, false);
        await button(page, 'Place here').click();
        await expect(button(page, 'Saving')).toBeVisible();
        await back(page, route);
        await expect(button(page, 'Saving…')).toBeDisabled();
        await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
        await expect(button(page, 'Saved')).toBeVisible();
        await back(page, route);
        await expect(page.getByLabel('Drawing canvas')).toBeVisible({ timeout: 2000 });
        expect((await worldFile(page)).world.objects).toMatchObject([{ name: 'Creation 1' }]);
    });

    for (const resume of ['reload', 'Continue']) {
        test(route + ' reaches the drawing from a placement after ' + resume, async ({ page }) => {
            await page.goto('/#studio');
            for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Choose spot']) {
                await button(page, name).click();
            }
            await expect(button(page, 'Preview')).toBeVisible();
            if (resume === 'reload') {
                await page.reload();
            }
            else {
                await button(page, 'Home screen').click();
                await button(page, 'Continue').click();
            }
            await expect(button(page, 'Place here')).toBeVisible();
            await back(page, route);
            await expect(button(page, 'Choose spot')).toBeVisible();
            await back(page, route);
            await expect(button(page, 'Make 3D')).toBeVisible({ timeout: 2000 });
            await button(page, 'Build').click();
            await expect(button(page, 'Place here')).toBeVisible();
            await back(page, route);
            await expect(button(page, 'Make 3D')).toBeVisible();
        });
    }

    test(route + ' closes Advanced, then tools, then placement', async ({ page }) => {
        await page.goto('/#studio');
        for (const name of ['Ideas', 'Use starter', 'Make 3D', 'Choose spot', 'More tools']) {
            await button(page, name).click();
        }
        const advanced = page.getByText('Advanced', { exact: true });
        await advanced.click();
        const height = page.getByLabel('Height (m)', { exact: true });
        await height.focus();
        await back(page, route);
        await expect(advanced).toBeFocused({ timeout: 1800 });
        await expect(height).toBeHidden();
        await back(page, route);
        await expect(button(page, 'More tools')).toBeFocused();
        await expect(button(page, 'Place here')).toBeVisible();
        await back(page, route);
        await expect(button(page, 'Choose spot')).toBeVisible();
    });
}

test('Home protects Place here until the creation is saved', async ({ page }) => {
    await page.goto('/');
    for (const action of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Choose spot']) {
        await button(page, action).click();
    }
    await expect(button(page, 'Preview')).toBeVisible();
    await page.evaluate(holdWorldSave, false);
    await button(page, 'Place here').click();
    await expect(button(page, 'Saving')).toBeVisible();
    await expect(button(page, 'Worlds')).toBeDisabled({ timeout: 2000 });
    const cue = page.getByText('Draw another when saved.', { exact: true });
    await expect(cue).toBeInViewport({ ratio: 1, timeout: 2300 });
    await picture(page, 'waiting-to-draw');
    await button(page, 'Home screen').click();

    await expect(button(page, 'New world')).toBeDisabled({ timeout: 2000 });
    await expect(button(page, 'Play together')).toBeDisabled();
    await expect(button(page, 'My library')).toBeDisabled();
    await expect(button(page, 'Draw new')).toBeDisabled();
    const resume = button(page, 'Continue');
    await expect(resume).toBeEnabled();
    await expect(resume).toContainText('Saving');
    await page.evaluate(holdWorldSave, true);
    await expect(button(page, 'New world')).toBeDisabled();
    await expect(resume).toContainText('Saving');
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await expect(button(page, 'New world')).toBeEnabled();
    await expect(button(page, 'Draw new')).toBeEnabled();
    await expect(resume).not.toContainText('Saving');

    await page.reload();
    await resume.click();
    expect((await worldFile(page)).world.objects).toMatchObject([{ name: 'Creation 1' }]);
});

test('More tools keeps placement tabs locked until Place here finishes', async ({ page }) => {
    await page.goto('/');
    for (const action of ['Start drawing', 'Ideas', 'Use starter', 'Make 3D', 'Choose spot', 'More tools']) {
        await button(page, action).click();
    }
    await page.evaluate(holdWorldSave, false);
    await button(page, 'Place here').click();
    await expect(button(page, 'Saving')).toBeVisible();
    for (const name of ['Draw', 'Create 3D', 'Build']) {
        await expect(button(page, name)).toBeDisabled({ timeout: 2000 });
    }
    await page.evaluate(() => document.dispatchEvent(new Event('release-save')));
    await expect(button(page, 'Saved')).toBeVisible();
    await button(page, 'Build tools').click();
    await page.getByRole('navigation').getByRole('button', { name: 'Draw', exact: true }).click();
    await expect(page.getByLabel('Drawing canvas')).toBeVisible();
    expect((await worldFile(page)).world.objects).toMatchObject([{ name: 'Creation 1' }]);
});

for (const route of ['Escape', 'Browser Back', 'Back one stage']) {
    test(
        route + ' leaves the switch then Powers without moving the swimmer or replaying the save',
        async ({ page }) => {
            await page.goto('/#studio');
            for (
                const action of [
                    'Ideas',
                    'Use starter',
                    'Make 3D',
                    'Powers',
                    'Swim',
                    'Place in world',
                    'Powers',
                    'Walk'
                ]
            ) {
                await button(page, action).click();
            }
            await expect(button(page, 'Switch to Walk')).toBeVisible();
            await back(page, route);
            await expect(button(page, 'Swim')).toHaveAttribute('aria-pressed', 'true');
            await back(page, route);
            await expect(button(page, 'Water')).toHaveAttribute('aria-pressed', 'true');
            await button(page, 'Place here').click();
            await expect(page.getByText(/lives here · Saved/)).toBeVisible();
            await back(page, route);
            await expect(button(page, 'Place here')).toHaveCount(0);
            expect((await worldFile(page)).world.objects).toMatchObject([{ swim: { mode: 'Free swim' } }]);
        }
    );
}
