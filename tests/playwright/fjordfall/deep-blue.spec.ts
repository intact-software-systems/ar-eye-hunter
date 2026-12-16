import { expect, test } from '@playwright/test';

import { button, picture } from './studio-controls.ts';

const missions = [
    {
        name: 'The Deep Blue',
        starter: 'Submarine',
        forward: 'Gas',
        first: 'Collect Pearl',
        after: 'Reach Bell via kelp left or coral right'
    },
    { name: 'Cloud Kingdom', starter: 'Airship', forward: 'Forward', first: 'Collect Star', after: 'Reach Sky Crown' },
    {
        name: 'Dragon Island',
        starter: 'Emberling',
        forward: 'Forward',
        first: 'Collect Ember',
        after: 'Reach Dragon via fire left or ice right'
    },
    {
        name: 'The Enchanted Forest',
        starter: 'Lantern',
        forward: 'Gas',
        first: 'Reach Dusk lamp',
        after: 'Reach Dawn lamp',
        steps: 3
    },
    {
        name: 'The Forgotten Valley',
        starter: 'Tinker',
        forward: 'Gas',
        first: 'Collect Gear',
        after: 'Collect Coil',
        steps: 4
    }
];

for (const mission of missions) {
    test('take a drawing into ' + mission.name + ' offline', async ({ page, context, hasTouch }) => {
        await page.goto('/');
        await page.evaluate(async () => {
            await navigator.serviceWorker.ready;
        });
        await context.setOffline(true);
        for (const name of ['Choose world', 'Adventures', mission.name]) {
            await button(page, name).click();
        }
        if (hasTouch) {
            await button(page, 'Use starter').click();
        }
        else {
            await button(page, 'Draw something new').click();
            await page.getByLabel('New drawing blocks').click();
            await button(page, 'Use drawing').click();
        }
        if (mission.name === 'Dragon Island') {
            await button(page, 'Crawl').click();
        }
        await button(page, 'Start adventure').click();
        await expect(page.getByText('Quest 0 / ' + (mission.steps ?? 2) + ' · ' + mission.first)).toBeVisible();
        await expect(button(page, hasTouch ? 'Exit ' + mission.starter : 'Exit My ride')).toBeVisible();
        await picture(page, mission.starter);
        if (hasTouch) {
            await button(page, mission.forward).hover();
            await page.mouse.down();
        }
        else {
            await page.keyboard.down('w');
        }
        try {
            await expect(page.getByText('Quest 1 / ' + (mission.steps ?? 2) + ' · ' + mission.after)).toBeVisible({
                timeout: 16000
            });
        }
        finally {
            if (hasTouch) {
                await page.mouse.up();
            }
            else {
                await page.keyboard.up('w');
            }
        }
        await picture(page, 'route');
    });
}
