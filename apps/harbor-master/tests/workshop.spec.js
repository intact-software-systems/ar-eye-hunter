import { expect, test } from '@playwright/test';

test('four guest devices draw, release one shared drop, and reopen the board', async ({ browser, baseURL }) => {
    test.setTimeout(125000);
    const seats = [];
    const ignoreHTTPSErrors = process.env.DROPWORKS_TEST_SELF_SIGNED === '1';
    try {
        async function join(url, host) {
            const context = await browser.newContext({ ignoreHTTPSErrors, viewport: { width: 830, height: 700 } });
            seats.push(context);
            const page = await context.newPage();
            await page.goto(url);
            await page.locator('#multiplayer').click();
            await expect(page.locator('#room-status')).toContainText('/4 players', { timeout: 18000 });
            if (host) await expect(page.locator('#sharing')).toBeVisible();
            return page;
        }
        const host = await join(baseURL, true);
        const invitation = await host.locator('#invite').inputValue();
        const duplicate = await host.context().newPage();
        await duplicate.goto(invitation);
        await duplicate.locator('#multiplayer').click();
        await expect(duplicate.locator('#room-status')).toContainText('already open');
        await duplicate.close();
        const players = [host];
        for (let i = 0; i < 3; i++) players.push(await join(invitation, false));
        await expect(host.locator('#room-status')).toContainText('4/4');
        const overflow = await browser.newContext({ ignoreHTTPSErrors });
        seats.push(overflow);
        const fifth = await overflow.newPage();
        await fifth.goto(invitation);
        await fifth.locator('#multiplayer').click();
        await expect(fifth.locator('#room-status')).toContainText(/full|capacity/i);
        await overflow.close();
        await host.locator('#challenge').selectOption('pottery');
        for (const page of players) await expect(page.locator('h1')).toHaveText('Pottery Shop');
        await host.getByRole('button', { name: 'Surprise me' }).click();
        await expect(host.locator('#challenge')).not.toHaveValue('pottery');
        const postcard = await host.locator('#challenge').inputValue();
        const objective = await host.locator('.heading p').textContent();
        for (const page of players.slice(1)) {
            await expect(page.locator('#challenge')).toHaveValue(postcard);
            await expect(page.locator('.heading p')).toHaveText(objective);
            await expect(page.getByRole('button', { name: 'Surprise me' })).toBeDisabled();
        }
        // Watch a guest's brush before it commits, then let everyone overlap that area.
        const brushBoard = await players[1].locator('#drawing').boundingBox();
        await players[1].mouse.move(brushBoard.x + 120, brushBoard.y + 100);
        await players[1].mouse.down();
        await players[1].mouse.move(brushBoard.x + 180, brushBoard.y + 110, { steps: 6 });
        await expect.poll(() => host.locator('#drawing').evaluate(canvas =>
            canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((v, i) => i % 4 === 3 && v > 0)
        )).toBe(true);
        await players[1].mouse.up();
        await expect(host.locator('#count')).toHaveText('1 shape');
        await players[1].locator('#undo').click();
        await expect(host.locator('#count')).toHaveText('0 shapes');
        await Promise.all(players.map(async (page, i) => {
            const board = await page.locator('#drawing').boundingBox();
            await page.mouse.move(board.x + board.width * .48, board.y + board.height * .2);
            await page.mouse.down();
            await page.mouse.move(board.x + board.width * (.5 + .04 * i), board.y + board.height * .25, { steps: 4 });
            await page.mouse.up();
        }));
        for (const page of players) await expect(page.locator('#count')).toHaveText('4 shapes');
        await players[2].locator('#undo').click();
        for (const page of players) await expect(page.locator('#count')).toHaveText('3 shapes');
        for (const page of players.slice(0, 3)) await page.locator('#drop').click();
        await expect(host.locator('#phase')).toHaveText('Drawing');
        await expect(host.locator('#room-status')).toContainText('3 ready');
        await expect(players[1].locator('#drop')).toHaveText('Keep drawing');
        await players[3].locator('#drop').click();
        for (const page of players) await expect(page.locator('#outcome')).toBeVisible({ timeout: 50000 });
        const result = await host.locator('#outcome').textContent();
        for (const page of players.slice(1)) await expect(page.locator('#outcome')).toHaveText(result);
        // Isolate the WebGL geometry from browser-specific JPEG compositing.
        const screenshot = { style: '.backdrop, .paper, .phase, #outcome, #drawing { visibility: hidden !important } .board { background: white !important }' };
        const hostFrame = await host.locator('#scene').screenshot(screenshot);
        for (const page of players.slice(1)) {
            const guestFrame = await page.locator('#scene').screenshot(screenshot);
            const difference = await page.evaluate(async frames => {
                const [host, guest] = await Promise.all(frames.map(async frame => {
                    const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + frame)).blob());
                    const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
                    ctx.drawImage(image, 0, 0);
                    return ctx.getImageData(0, 0, image.width, image.height);
                }));
                if (host.width !== guest.width || host.height !== guest.height) return Infinity;
                return host.data.reduce((max, value, i) => Math.max(max, Math.abs(value - guest.data[i])), 0);
            }, [hostFrame.toString('base64'), guestFrame.toString('base64')]);
            expect(difference).toBeLessThanOrEqual(2);
        }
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
    } finally {
        await Promise.all(seats.map(context => context.close()));
    }
});
