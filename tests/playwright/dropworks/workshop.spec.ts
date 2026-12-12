import { expect, test } from '@playwright/test';

import {
    readBoundingBox,
    readCanvasHasInk,
    readTextContent
} from './board-browser.ts';
import { expectSharedPoses } from './expect-shared-poses.ts';
import { workshopTest } from './workshop-test.ts';
import { readCheckpointUpdate, readSavedDrawing } from './workshop-wire.ts';

workshopTest(
    'four guest devices draw, release one shared drop, and reopen the board',
    async ({ baseURL, browser, player }) => {
        test.setTimeout(125000);
        const host = await player('/');
        await expect(host.locator('#sharing')).toBeVisible();
        const invitation = await host.locator('#invite').inputValue();
        const duplicate = await host.context().newPage();
        await duplicate.goto(invitation);
        await duplicate.locator('#multiplayer').click();
        await expect(duplicate.locator('#room-status')).toContainText('already open');
        await duplicate.close();
        const players = [host];
        for (let i = 0; i < 3; i++) {
            players.push(await player(invitation));
        }
        await expect(host.locator('#room-status')).toContainText('4/4');
        const overflow = await browser.newContext({
            baseURL,
            ignoreHTTPSErrors: process.env.DROPWORKS_TEST_SELF_SIGNED === '1'
        });
        try {
            const fifth = await overflow.newPage();
            await fifth.goto(invitation);
            await fifth.locator('#multiplayer').click();
            await expect(fifth.locator('#room-status')).toContainText(/full|capacity/i);
        }
        finally {
            await overflow.close();
        }
        await host.locator('#challenge').selectOption('pottery');
        for (const page of players) {
            await expect(page.locator('h1')).toHaveText('Pottery Shop');
        }
        await host.getByRole('button', { name: 'Surprise me' }).click();
        await expect(host.locator('#challenge')).not.toHaveValue('pottery');
        const postcard = await host.locator('#challenge').inputValue();
        const objective = await readTextContent(host.locator('.heading p'));
        for (const page of players.slice(1)) {
            await expect(page.locator('#challenge')).toHaveValue(postcard);
            await expect(page.locator('.heading p')).toHaveText(objective);
            await expect(page.getByRole('button', { name: 'Surprise me' })).toBeDisabled();
        }
        // Watch a guest's brush before it commits, then let everyone overlap that area.
        const brushBoard = await readBoundingBox(players[1].locator('#drawing'));
        await players[1].mouse.move(brushBoard.x + 120, brushBoard.y + 100);
        await players[1].mouse.down();
        await players[1].mouse.move(brushBoard.x + 180, brushBoard.y + 110, { steps: 6 });
        await expect.poll(() => readCanvasHasInk(host.locator('#drawing'))).toBe(true);
        await players[1].mouse.up();
        await expect(host.locator('#count')).toHaveText('1 shape');
        await players[1].locator('#undo').click();
        await expect(host.locator('#count')).toHaveText('0 shapes');
        const cpu = await Promise.all(players.map((page) => page.context().newCDPSession(page)));
        await Promise.all(cpu.map((session) => session.send('Emulation.setCPUThrottlingRate', { rate: 3 })));
        await Promise.all(players.map(async (page) => {
            await expect(page.locator('#room-status')).toContainText('4/4 players');
            await expect(page.locator('#count')).toHaveText('0 shapes');
            await expect(page.locator('#drawing')).toHaveAttribute('aria-disabled', 'false');
            await expect(page.locator('#drawing')).toHaveAttribute('aria-busy', 'false');
        }));
        const writers = new Set<number>();
        const artists = new Set<string>();
        for (const [index, page] of players.entries()) {
            page.on('response', (response) => {
                const request = response.request();
                if (request.method() !== 'PUT' || !response.ok() || readCheckpointUpdate(request) === undefined) {
                    return;
                }
                writers.add(index);
                for (const stroke of readSavedDrawing(request)?.strokes ?? []) {
                    artists.add(stroke.owner);
                }
            });
        }
        await Promise.all(players.map(async (page, i) => {
            const board = await readBoundingBox(page.locator('#drawing'));
            await page.mouse.move(board.x + board.width * .48, board.y + board.height * .2);
            await page.mouse.down();
            await expect(page.locator('#drawing'), 'player ' + (i + 1) + ' admits its pointer')
                .toHaveAttribute('aria-busy', 'true');
            expect(await page.locator('#drawing').evaluate((canvas) => canvas.hasPointerCapture(1))).toBe(true);
            await page.mouse.move(board.x + board.width * (.5 + .04 * i), board.y + board.height * .25, { steps: 4 });
            await page.mouse.up();
        }));
        await expect.poll(() => Promise.all(players.map((page) => page.locator('#count').textContent())), {
            timeout: 20000
        }).toEqual(Array(4).fill('4 shapes'));
        expect([...writers]).toEqual([0]);
        expect(artists.size).toBe(4);
        await Promise.all(cpu.map((session) => session.send('Emulation.setCPUThrottlingRate', { rate: 1 })));
        await Promise.all(cpu.map((session) => session.detach()));
        await players[2].locator('#undo').click();
        for (const page of players) {
            await expect(page.locator('#count')).toHaveText('3 shapes');
        }
        for (const page of players.slice(0, 3)) {
            await page.locator('#drop').click();
        }
        await expect(host.locator('#phase')).toHaveText('Drawing');
        await expect(host.locator('#room-status')).toContainText('3 ready');
        await expect(players[1].locator('#drop')).toHaveText('Keep drawing');
        await players[3].locator('#drop').click();
        for (const page of players) {
            await expect(page.locator('#outcome')).toBeVisible({ timeout: 50000 });
        }
        const result = await readTextContent(host.locator('#outcome'));
        for (const page of players.slice(1)) {
            await expect(page.locator('#outcome')).toHaveText(result);
        }
        await expectSharedPoses(host, players.slice(1));
        await players[1].reload();
        await players[1].locator('#multiplayer').click();
        await expect(players[1].locator('#outcome')).toHaveText(result, { timeout: 18000 });
        await expect(players[1].locator('#challenge')).toHaveValue(postcard);
        await expect(players[1].locator('.heading p')).toHaveText(objective);
        await host.locator('#drop').click();
        for (const page of players) {
            await expect(page.locator('#phase')).toHaveText('Drawing');
            await expect(page.locator('#count')).toHaveText('3 shapes');
        }
    }
);

workshopTest('a host can show and hide the invitation QR while guests join the same board', async ({ player }) => {
    const host = await player('/');
    const show = host.getByRole('button', { name: /Players .*Invite/ });
    const qr = host.getByRole('img', { name: 'QR code for this workshop invitation', includeHidden: true });
    await expect(qr).toBeHidden();
    await show.click();
    await expect(qr).toBeVisible();
    await expect.poll(() => qr.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await host.getByRole('button', { name: 'Hide QR code' }).click();
    await expect(qr).toBeHidden();
    const guest = await player(await host.locator('#invite').inputValue());
    await expect(host.locator('#room-status')).toContainText('2/4 players');
    await expect(guest.getByRole('button', { name: /Players .*Invite/ })).toBeHidden();
    await show.click();
    await host.keyboard.press('Escape');
    await expect(qr).toBeHidden();
});

workshopTest('an invitation shared after switching challenges previews the current board', async ({ player, browser }) => {
    const host = await player('/');
    await host.locator('#challenge').selectOption('pancake');
    await expect(host.locator('h1')).toHaveText('The Emergency Pancake');
    await host.getByRole('button', { name: /Players .*Invite/ }).click();
    const guest = await browser.newPage();
    try {
        await guest.goto('/');
        await expect(guest.getByRole('button', { name: 'Play with friends' })).toBeVisible();
        await guest.goto(await host.locator('#invite').inputValue());
        await expect(guest.getByRole('dialog')).toHaveAccessibleName('Join The Emergency Pancake');
    }
    finally {
        await guest.close();
    }
});
