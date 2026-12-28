import { expect, test } from '@playwright/test';
import { hostGameNight } from '../guest-lobby.ts';
import { hostParty, offerParty } from './households.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });

for (const [flag, query] of [['TABLE_NEARBY', 'find'], ['TABLE_PARTIES', 'party=home']] as const) {
    if (process.env[flag] === 'false') {
        test(`a disabled ?${query} shortcut stays in the library`, async ({ page }) => {
            const requests: string[] = [];
            page.on('request', (request) => {
                const { pathname } = new URL(request.url());
                if (pathname.startsWith('/api/state/')) {
                    requests.push(pathname);
                }
            });
            await page.goto('/?' + query);
            await expect(page.getByRole('button', { name: 'Play with friends' })).toBeVisible();
            expect(requests).toEqual([]);
        });
    }
}

if (process.env.TABLE_PARTIES !== 'false' && process.env.TABLE_GAME_NIGHT_API !== 'false') {
    test('a party host can withdraw an offer before confirmation without leaving the party', async ({ browser, page }) => {
        const recipient = await browser.newPage({ viewport: { width: 390, height: 760 } });
        try {
            await Promise.all([
                hostParty(page, 'Blue house', '192.0.2.11'),
                hostParty(recipient, 'Red house', '192.0.2.12')
            ]);
            await hostGameNight(page);
            await offerParty(page, recipient);
            await expect(page.getByRole('button', { name: 'Withdraw offer' })).toHaveCount(0);
            await recipient.getByRole('button', { name: 'Withdraw offer' }).click();
            await expect(page.getByText('Invitation declined.')).toBeVisible();
            await expect(page.getByRole('button', { name: 'Confirm invitation' })).toHaveCount(0);
            await expect(recipient.getByRole('heading', { name: 'Red house' })).toBeVisible();
            await expect(recipient.getByRole('button', { name: 'Host Game Night' })).toBeVisible();
        }
        finally {
            await recipient.close();
        }
    });
}
