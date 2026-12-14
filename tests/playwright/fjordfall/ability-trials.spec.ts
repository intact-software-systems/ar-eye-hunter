import { expect, test } from '@playwright/test';

import { button, picture, place } from './studio-controls.ts';

const activities = [
    ['Drive', /steer/i],
    ['Fly', /ascend/i],
    ['Float', /water/i],
    ['Light up', /switch.*light/i],
    ['Play sound', /hear.*sound/i],
    ['Springboard', /walk into.*launch yourself/i],
    ['Open and close', /open.*again to close/i],
    ['Follow', /walk away/i],
    ['Move', /path/i],
    ['Pick up', /carry.*drop/i],
    ['Teleport', /walk into.*travel/i],
    ['Spin', /watch.*turn/i]
] as const;

for (const [ability, instruction] of activities) {
    test('Try ' + ability + ' explains how to test it', async ({ page }) => {
        await page.goto('/#studio');
        await button(page, 'Try the trout').click();
        if (ability === 'Teleport') {
            await place(page);
            await page.getByRole('navigation').getByRole('button', { name: 'Draw', exact: true }).click();
            await button(page, 'Try the trout').click();
        }
        await button(page, 'Make 3D').click();
        await button(page, 'Abilities').click();
        await button(page, ability).click();
        if (ability === 'Springboard') {
            await expect(page.getByText(/Launch players.*Bob/i)).toBeVisible();
        }
        if (ability === 'Move') {
            await button(page, 'Add point').click();
        }
        if (ability === 'Teleport') {
            await page.getByLabel('Destination').selectOption({ label: 'Creation 1' });
        }
        await button(page, 'Try ' + ability).click();
        const hint = page.getByRole('note', { name: 'How to try ' + ability });
        await expect(hint).toContainText(instruction);
        await expect(hint).toBeInViewport({ ratio: 1 });
        if (ability !== 'Springboard') {
            const key = ability === 'Fly'
                ? 'r'
                : ability === 'Follow'
                ? 's'
                : ['Drive', 'Float', 'Teleport'].includes(ability)
                ? 'w'
                : undefined;
            if (key) {
                await page.keyboard.down(key);
            }
            else if (ability !== 'Spin' && ability !== 'Move') {
                await page.keyboard.press('e');
            }
            await expect(page.getByRole('status', { name: 'Ability worked' })).toBeInViewport({ ratio: 1 });
            if (key) {
                await page.keyboard.up(key);
            }
            await button(page, 'Back').click();
            await expect(hint).toHaveCount(0);
            await expect(button(page, 'Try ' + ability)).toBeVisible();
        }
        if (ability === 'Springboard') {
            await expect(page.getByText('Testing Springboard', { exact: true })).toBeVisible();
            const success = page.getByRole('status', { name: 'Ability worked' });
            await expect(success).toHaveCount(0);
            await page.keyboard.down('w');
            await expect(success).toContainText('You launched');
            await page.keyboard.up('w');
            await expect(success).toBeInViewport({ ratio: 1 });
            await picture(page, 'springboard');
            const contrast = await button(page, 'Keep ability').evaluate((button) => {
                function luminance(colour: string) {
                    const [r, g, b] = (colour.match(/\d+/g) ?? []).slice(0, 3).map((channel) => {
                        const value = Number(channel) / 255;
                        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
                    });
                    return r * 0.2126 + g * 0.7152 + b * 0.0722;
                }
                const style = getComputedStyle(button);
                const text = luminance(style.color);
                const background = luminance(style.backgroundColor);
                return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
            });
            expect(contrast).toBeGreaterThanOrEqual(4.5);
            await button(page, 'Restart').click();
            await expect(hint).toBeVisible();
            await expect(success).toHaveCount(0);
            await button(page, 'Keep ability').click();
            await expect(hint).toHaveCount(0);
        }
    });
}

test('flight controls stay in place as the speed reaches double digits', async ({ page }) => {
    await page.goto('/#studio');
    await button(page, 'Try the trout').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Abilities').click();
    await button(page, 'Fly').click();
    await button(page, 'Try Fly').click();
    await expect(page.getByText('0 km/h', { exact: true })).toBeVisible();
    const camera = button(page, 'Camera');
    const before = await camera.boundingBox();
    await page.keyboard.down('r');
    await page.keyboard.down('w');
    await expect(page.getByText(/^[1-9][0-9] km\/h$/)).toBeVisible();
    expect(await camera.boundingBox()).toEqual(before);
});

test('offer only the relevant test and explain missing setup before a trial', async ({ page }) => {
    await page.goto('/#studio');
    for (const name of ['Try the trout', 'Make 3D', 'Abilities', 'Move']) {
        await button(page, name).click();
    }
    await expect(button(page, 'Try it')).toHaveCount(0, { timeout: 1500 });
    await expect(button(page, 'Try Move')).toBeDisabled();
    await expect(button(page, 'Keep ability')).toBeDisabled();
    await expect(page.getByRole('alert')).toContainText('Add a point');
    await button(page, 'Add point').click();
    await expect(button(page, 'Try Move')).toBeEnabled();
    await button(page, 'Close settings').click();
    await expect(button(page, 'Try it')).toBeVisible();
    await button(page, 'Teleport').click();
    await expect(page.getByRole('alert')).toContainText('Place another creation');
    await expect(button(page, 'Try Teleport')).toBeDisabled();
    await button(page, 'Close settings').click();
    await button(page, 'Spin').click();
    const spin = page.getByRole('slider', { name: /°/ });
    await spin.press('Home');
    for (let i = 0; i < 5; i++) {
        await spin.press('PageUp');
    }
    await expect(spin).toHaveValue('0');
    await expect(button(page, 'Try Spin')).toBeDisabled();
    await expect(button(page, 'Keep ability')).toBeEnabled();
    await expect(page.getByRole('alert')).toContainText('speed');
});
