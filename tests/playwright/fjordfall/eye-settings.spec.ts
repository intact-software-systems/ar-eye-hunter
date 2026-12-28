import { expect, test } from '@playwright/test';

import { button, fillSquare, picture, worldFile } from './studio-controls.ts';

for (const style of ['Pair', 'Lens']) {
    test(
        'give a drawing a distinct ' + style + ' on Low and keep the expression offline',
        async ({ page, context }) => {
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await page.goto('/');
            await button(page, 'Settings').click();
            await page.getByLabel('Graphics quality').selectOption('Low');
            await button(page, 'Close').click();
            await button(page, 'Start drawing').click();
            await button(page, 'Draw mine').click();
            await button(page, style === 'Pair' ? 'Colour #fff0d6' : 'Colour #12151c').click();
            await fillSquare(page);
            for (const name of ['Make 3D', 'Bring to life', 'Face', 'Pair']) {
                await button(page, name).click();
            }
            await expect(page.getByText('Looks towards visitors.', { exact: true })).toBeVisible();
            await button(page, 'Details').click();
            const eyes = button(page, 'Eye settings');
            await expect(eyes).toBeInViewport({ ratio: 1, timeout: 2500 });
            await eyes.click();
            const preview = page.getByLabel('Face preview');
            for (const [name, label] of [['Gaze', 'Left'], ['Eye depth', 'Raised'], ['Highlight', 'Twin']]) {
                const select = page.getByRole('combobox', { name, exact: true });
                const before = await preview.screenshot();
                await select.selectOption({ label });
                await expect.poll(async () => (await preview.screenshot()).equals(before)).toBe(false);
            }
            await button(page, 'Move left eye').click();
            const centred = await preview.screenshot();
            await button(page, 'Move up').click();
            await expect.poll(async () => (await preview.screenshot()).equals(centred)).toBe(false);
            await button(page, 'Done moving').click();
            if (style === 'Lens') {
                for (const name of ['Back to details', 'Back to eyes', 'Lens']) {
                    await button(page, name).click();
                }
                await expect(page.getByText('Looks left.', { exact: true })).toBeVisible({ timeout: 2000 });
                await button(page, 'Flip').click();
                await expect(page.getByText('Looks left.', { exact: true })).toBeVisible({ timeout: 2000 });
                await button(page, 'Flip').click();
            }
            await picture(page, 'preview-' + style);
            await expect(button(page, 'Keep face')).toBeInViewport({ ratio: 1 });
            for (const name of ['Keep face', 'Place in world', 'Place']) {
                await button(page, name).click();
            }
            await expect(button(page, 'Saved')).toBeVisible();
            await page.evaluate(async () => {
                await navigator.serviceWorker.ready;
            });
            await context.setOffline(true);
            await page.reload();
            const face = (await worldFile(page)).world.objects[0].faceDesign;
            expect(face).toMatchObject({ style, gaze: 'Left', eyeDepth: 'Raised', highlight: 'Twin' });
            if (style === 'Pair') {
                expect(face?.positions).toEqual({ leftEye: { x: 0, y: 1 } });
            }
            else {
                expect(face?.positions).toBeUndefined();
            }
            await button(page, 'Close').click();
            await button(page, 'Visit creation').click();
            await expect(button(page, 'Edit world')).toBeVisible();
            await picture(page, 'play-' + style);
        }
    );
}
