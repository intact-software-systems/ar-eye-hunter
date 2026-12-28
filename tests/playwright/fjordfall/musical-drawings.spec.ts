import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    button,
    drawBoot,
    picture,
    worldFile
} from './studio-controls.ts';
import { openEditorSettings } from './worlds-controls.ts';

async function compose(page: Page) {
    await button(page, 'Ideas').click();
    await button(page, 'Use starter').click();
    await button(page, 'Make 3D').click();
    await button(page, 'Powers').click();
    await button(page, 'Make music').click();
    await button(page, 'Beat 1').click();
    for (const note of ['G', 'E', 'C']) {
        await button(page, 'Note ' + note).click();
    }
    await expect(page.getByRole('dialog', { name: 'Make music' }).getByRole('status')).toContainText('G · E · C');
}

test('play a tune and keep it on the drawing through reload', async ({ page }) => {
    await page.goto('/#studio');
    await compose(page);
    const notes = await page.evaluateHandle(() => {
        const notes: number[] = [];
        const start = OscillatorNode.prototype.start;
        OscillatorNode.prototype.start = function (when) {
            notes.push(this.frequency.value);
            start.call(this, when);
        };
        return notes;
    });
    await button(page, 'Listen').click();
    await expect.poll(() => notes.evaluate((values) => values.slice(-3))).toEqual([392, 330, 262]);
    await picture(page, 'music');
    await button(page, 'Keep tune').click();
    await button(page, 'Make music').click();
    await button(page, 'Note A').click();
    await button(page, 'Cancel').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    await expect(button(page, 'Saved')).toBeVisible();
    await page.reload();
    const { world } = await worldFile(page);
    expect(world.objects[0].abilities).toMatchObject({ enabled: ['Play sound'], sound: 'Song GEC' });
});

test('compose in silence without overriding mute and undo the tune', async ({ page }) => {
    await page.goto('/#studio');
    await openEditorSettings(page);
    await page.getByRole('combobox', { name: 'Sound', exact: true }).selectOption('Muted');
    await expect(page.getByText('Sound saved on this device.')).toBeVisible();
    await button(page, 'Close').click();
    await compose(page);
    await expect(button(page, 'Listen')).toBeDisabled();
    await expect(page.getByRole('dialog')).toContainText('Muted');
    await button(page, 'Keep tune').click();
    await button(page, 'Undo').click();
    await button(page, 'Place in world').click();
    await button(page, 'Place').click();
    const { world } = await worldFile(page);
    expect(world.objects[0].abilities?.enabled ?? []).not.toContain('Play sound');
});

test('restore the saved song after trying a bell in sound settings', async ({ page }) => {
    await page.goto('/#studio');
    await compose(page);
    for (const name of ['Keep tune', 'Place in world', 'Place', 'Build tools', 'Play sound']) {
        await button(page, name).click();
    }
    const sound = page.getByRole('combobox', { name: 'Sound', exact: true });
    await expect(sound).toHaveValue('Song GEC');
    await sound.selectOption('Bell');
    await expect(sound.getByRole('option', { name: 'Song GEC' })).toHaveCount(1);
    await sound.selectOption('Song GEC');
    await expect(button(page, 'Listen to Song GEC')).toBeEnabled();
});

test('a painted boot can keep its light and play a tune suggested by its colours', async ({ page }) => {
    await page.goto('/');
    await button(page, 'Start drawing').click();
    await button(page, 'Draw mine').click();
    await drawBoot(page);
    for (
        const name of [
            'Make 3D',
            'Paint',
            'Magic paint',
            'Embers',
            'Keep paint',
            'Powers',
            'Abilities',
            'Light up',
            'Keep ability',
            'Powers',
            'Make music'
        ]
    ) {
        await button(page, name).click();
    }
    const notes = page.getByRole('dialog', { name: 'Make music' }).getByRole('status');
    const original = await notes.innerText();
    await button(page, original.startsWith('A') ? 'Note C' : 'Note A').click();
    await expect(notes).not.toHaveText(original);
    await button(page, 'From colours').click();
    await expect(notes).toHaveText(original);
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(button(page, 'Keep tune')).toBeInViewport({ ratio: 1, timeout: 1500 });
    await picture(page, 'boot-score');
    for (const name of ['Keep tune', 'Place in world', 'Place']) {
        await button(page, name).click();
    }
    const { world } = await worldFile(page);
    expect(world.objects[0].abilities?.enabled).toEqual(expect.arrayContaining(['Light up', 'Play sound']));
    expect(world.objects[0].abilities?.sound).toBe('Song ' + original.split(' · ').join(''));
    expect(Object.values(world.objects[0].surfaceEffects!)).toContain('Lava');
});
