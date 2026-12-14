import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { button, picture } from './studio-controls.ts';

async function releaseTrout(page: Page) {
    const start = new Date('2026-01-01T12:00:00Z');
    await page.clock.install({ time: start });
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Bring to life', 'Swim', 'Choose world', 'Archipelago']) {
        await button(page, name).click();
    }
    await page.clock.pauseAt(new Date(start.getTime() + 60000));
    await button(page, 'Release fish').click();
    await expect(button(page, 'Follow fish')).toBeVisible();
    await advanceFrames(page, 1);
}

async function advanceFrames(page: Page, count: number) {
    // Keep each frame within the fixed-step clock's catch-up limit.
    for (let frame = 0; frame < count; frame++) {
        await page.clock.fastForward(75);
    }
}

async function guideToFish(page: Page) {
    await button(page, 'Map').click();
    await page.getByLabel('Landmark').selectOption({ label: 'Creation 1' });
    await button(page, 'Guide me').click();
    await expect(page.getByLabel('Landmark')).toHaveCount(0);
    await advanceFrames(page, 2);
    return page.getByLabel('Waypoint directions');
}

test('watch the released trout from shore and follow it after walking', async ({ page }) => {
    await releaseTrout(page);
    await advanceFrames(page, 2);
    await picture(page, 'shore-settled');
    await advanceFrames(page, 12);
    await picture(page, 'shore-moving');
    await advanceFrames(page, 18);
    const guide = await guideToFish(page);
    await expect(guide).toContainText('Creation 1 · Ahead ·');
    await page.keyboard.down('d');
    await advanceFrames(page, 20);
    await page.keyboard.up('d');
    await expect(guide).not.toContainText('Creation 1 · Ahead ·');
    await button(page, 'Follow fish').click();
    await advanceFrames(page, 2);
    await expect(guide).toContainText('Arrived');
    await button(page, 'Return to shore').click();
    await button(page, 'Add another').click();
    await button(page, 'Release fish').click();
    await expect(button(page, 'Add another')).toBeVisible();
    await advanceFrames(page, 20);
    await picture(page, 'shore-repeat');
});

test('reduced motion keeps the shore still as the trout swims left', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await releaseTrout(page);
    await advanceFrames(page, 32);
    await expect(await guideToFish(page)).toContainText('Ahead left');
});

test('a tap before opening Map stops the pan even when Map clears movement', async ({ page }) => {
    await releaseTrout(page);
    await page.keyboard.press('d');
    const guide = await guideToFish(page);
    await advanceFrames(page, 32);
    await expect(guide).toContainText('Ahead left');
});

test('phone shore controls stay above the released trout', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await releaseTrout(page);
    await advanceFrames(page, 14);
    const quick = button(page, 'Quick build');
    const help = button(page, 'Show controls');
    await expect(quick).toBeInViewport({ ratio: 1 });
    await expect(help).toBeInViewport({ ratio: 1 });
    const buildBox = (await quick.boundingBox())!;
    const helpBox = (await help.boundingBox())!;
    expect(buildBox.y + buildBox.height).toBeLessThanOrEqual(helpBox.y);
    // The moving trout's outline reaches y=357 in this portrait projection.
    expect(helpBox.y + helpBox.height).toBeLessThanOrEqual(357);
    for (const box of [buildBox, helpBox]) {
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
    await help.click();
    await expect(button(page, 'Hide controls')).toBeVisible();
    await quick.click({ trial: true });
});

for (const interruption of ['a quick movement tap', 'Follow and return', 'a reduced motion change']) {
    test(interruption + ' stops automatic panning between frames', async ({ page }) => {
        await releaseTrout(page);
        if (interruption === 'a quick movement tap') {
            await page.keyboard.press('d');
        }
        else if (interruption === 'Follow and return') {
            await button(page, 'Follow fish').click();
            await button(page, 'Return to shore').click();
        }
        else {
            const preference = await page.evaluateHandle(() => {
                const motion = matchMedia('(prefers-reduced-motion: reduce)');
                return {
                    changed: new Promise<void>((resolve) =>
                        motion.addEventListener('change', () => resolve(), { once: true })
                    )
                };
            });
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await preference.evaluate(({ changed }) => changed);
            await preference.dispose();
            await page.emulateMedia({ reducedMotion: 'no-preference' });
        }
        await advanceFrames(page, 32);
        await expect(await guideToFish(page)).toContainText('Ahead left');
    });
}
