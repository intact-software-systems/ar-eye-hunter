import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join } from 'node:path';

import { button } from './studio-controls.ts';

for (
    const { residents, serviceWorkers } of [
        { residents: false, serviceWorkers: 'block' },
        { residents: true, serviceWorkers: 'allow' }
    ] as const
) {
    test.describe('Meet residents ' + (residents ? 'on' : 'off'), () => {
        test.use({ serviceWorkers });

        test('phone probe measures one Fjordfall entry and restores WebGL drawing', async ({ page }, info) => {
            test.skip(info.project.name !== 'phone');
            const probe = stripTypeScriptTypes(readFileSync(join(dirname(info.file), 'phone-probe.ts'), 'utf8'));
            await page.goto('/');
            await button(page, 'Choose world').tap();
            const choice = page.getByRole('checkbox', { name: 'Meet residents' });
            await choice.setChecked(residents);
            await expect(choice).toBeEnabled();

            const shellBytes = await page.evaluate(async (serviceWorkers) => {
                const unrelated = await caches.open('another-app');
                await unrelated.put('/index.html', new Response('excluded'));
                if (serviceWorkers === 'block') {
                    return 'unavailable';
                }
                await navigator.serviceWorker.ready;
                const name = (await caches.keys()).find((key) => key.startsWith('fjordfall-shell-'));
                if (!name) {
                    throw new Error('Fjordfall shell missing');
                }
                const shell = await caches.open(name);
                const files = await shell.matchAll();
                const sizes = await Promise.all(files.map(async (file) => (await file.blob()).size));
                return sizes.reduce((total, size) => total + size, 0);
            }, serviceWorkers);

            const draw = await page.evaluateHandle(() => WebGL2RenderingContext.prototype.drawElements);
            const [result] = await Promise.all([page.evaluate(probe), button(page, 'Fjordfall').tap()]);
            await button(page, 'Play menu').click();
            await expect(button(page, residents ? 'Hide residents' : 'Show residents')).toBeVisible();
            await button(page, 'Close').click();
            expect(result).toEqual({
                residents,
                firstMs: expect.any(Number),
                p95Ms: expect.any(Number),
                over33: expect.any(Number),
                intervals: 90,
                shellBytes
            });
            const logs = (await page.consoleMessages()).filter((message) => message.type() === 'log');
            expect(logs.filter((message) => message.text() === JSON.stringify(result))).toHaveLength(1);
            expect(await draw.evaluate((original) => WebGL2RenderingContext.prototype.drawElements === original)).toBe(
                true
            );
            await draw.dispose();
        });
    });
}
