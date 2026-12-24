import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { deployFleet } from '../battleship/deploy-fleet.ts';
import {
    copyInvitation,
    createGameNight,
    join,
    openInvitation,
    takeSeat
} from '../game-night/guest-lobby.ts';
import { startTable } from '../players.ts';

const field = process.env.VITE_TABLE_DIAGNOSTICS === 'true';
const name = 'Rallar diagnostics';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });

test('ordinary builds keep the developer drawer out of the library and lobby', async ({ page }) => {
    test.skip(field, 'Ordinary build only');
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
    await expect(page.getByRole('button', { name })).toHaveCount(0);
    if (process.env.TABLE_GAME_NIGHT_API !== 'false') {
        await createGameNight(page);
        await expect(page.getByRole('heading', { name: 'Game Night lobby' })).toBeVisible();
        await expect(page.getByRole('button', { name })).toHaveCount(0);
    }
});

test('a field tester can inspect alert readiness without contacting a server', async ({ page }) => {
    test.skip(!field, 'Field build only');
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
    const traffic: string[] = [];
    page.on('websocket', () => traffic.push('WebSocket'));
    page.on('request', (request) => {
        if (['fetch', 'xhr', 'ping'].includes(request.resourceType())) {
            traffic.push(request.resourceType());
        }
    });
    const dialog = await openDiagnostics(page);
    await expect(dialog).toContainText(/worker/i);
    await expect(dialog).toContainText(/permission/i);
    await expect(dialog).toContainText(/push/i);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(traffic).toEqual([]);
});

test('a Battleship spectator can share only the preview while the game proceeds', async ({ browser, page }) => {
    test.skip(!field || process.env.TABLE_GAME_NIGHT_API === 'false', 'Field build with Game Night only');
    test.setTimeout(60000);
    const host = await browser.newPage();
    const opponent = await browser.newPage();
    await createGameNight(host, 1, 'battleship');
    const link = await copyInvitation(host);
    for (const [guest, displayName] of [[opponent, 'Saffron'], [page, 'Mallow']] as const) {
        await openInvitation(guest, link);
        await join(guest, displayName);
    }
    await takeSeat(host);
    await takeSeat(opponent);
    await page.getByRole('button', { name: 'Watch', exact: true }).click();
    await expect(page.getByText('Deploying fleets')).toBeVisible();
    const navy = await deployFleet(host);
    const gold = await deployFleet(opponent);
    const moves = page.getByRole('list', { name: 'Moves' }).getByRole('listitem');
    await expect(moves).toHaveCount(2);
    const connections: string[] = [];
    page.on('websocket', () => connections.push('WebSocket'));
    await page.evaluate(() => {
        let copied = '';
        Object.defineProperty(navigator, 'clipboard', {
            value: {
                writeText: async (text: string) => {
                    // The displayed age may change between Playwright actions.
                    const preview = document.querySelector('[aria-label="Diagnostics preview"]');
                    if (preview?.textContent === text) {
                        copied = text;
                    }
                },
                readText: async () => copied
            }
        });
    });
    const dialog = await openDiagnostics(page);
    await expect(dialog).toContainText(/spectator|watching/i);
    await expect(dialog).toContainText(/revision\D*2\b/i);
    await expect(dialog).toContainText(/WebSocket/i);
    const fields = new URLSearchParams(new URL(link).hash.split('?')[1]);
    const secrets = [
        fields.get('groupId'),
        fields.get('invite'),
        JSON.stringify(navy.fleet),
        JSON.stringify(gold.fleet)
    ];
    await dialog.getByRole('button', { name: 'Copy diagnostics' }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(/revision\D*2\b/i.test(copied), 'Clipboard matches the preview at the moment of copy').toBe(true);
    for (const report of [await dialog.innerText(), copied]) {
        expect(secrets.some((value) => value && report.includes(value)), 'Lobby and ship placement stay private').toBe(
            false
        );
        expect(/Alex|Saffron|Mallow|fleet|carrier|deployed|\b[A-J](10|[1-9])\b|:\/\/|\b[0-9a-f-]{32,}\b/i.test(report))
            .toBe(false);
    }
    await host.getByRole('button', { name: 'Fire A1', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(moves).toHaveCount(3);
    expect(connections).toEqual([]);
    await Promise.all([host.close(), opponent.close()]);
});

test('Friend diagnostics distinguish the director from the local opponent', async ({ page, browser }) => {
    test.skip(!field, 'Field build only');
    test.setTimeout(60000);
    const guest = await browser.newPage();
    const invitation = await startTable(page, guest);
    for (const player of [page, guest]) {
        const dialog = await openDiagnostics(player);
        await expect(dialog).toContainText(
            player === page ? /friend.*host.*director.*local/i : /friend.*player.*director.*remote/i
        );
        const report = await dialog.innerText();
        expect(report.includes(invitation.code) || report.includes(invitation.link)).toBe(false);
    }
    await guest.close();
});

async function openDiagnostics(page: Page) {
    await page.getByRole('button', { name }).click();
    const dialog = page.getByRole('dialog', { name });
    await expect(dialog).toBeVisible();
    return dialog;
}
