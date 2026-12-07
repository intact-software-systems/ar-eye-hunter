import { expect, test } from '@playwright/test';
import { expectSharedPoses } from './expect-shared-poses.js';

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
        // Let a catch-up read overlap newer host acknowledgements, as on a slow phone.
        const cpu = await Promise.all(players.map(page => page.context().newCDPSession(page)));
        await Promise.all(cpu.map(session => session.send('Emulation.setCPUThrottlingRate', { rate: 3 })));
        for (const page of players.slice(1)) {
            await page.route('**/api/crdt/catch-up', async route => {
                const response = await route.fetch();
                await new Promise(resolve => setTimeout(resolve, 250));
                await route.fulfill({ response });
            });
        }
        await Promise.all(players.map(async page => {
            await expect(page.locator('#room-status')).toContainText('4/4 players');
            await expect(page.locator('#count')).toHaveText('0 shapes');
            await expect(page.locator('#drawing')).toHaveAttribute('aria-disabled', 'false');
            await expect(page.locator('#drawing')).toHaveAttribute('aria-busy', 'false');
        }));
        const observedAppends = new Map();
        const contributions = new Map();
        const acceptedFinishes = new Map();
        const boardWriters = new Set();
        const observeAppend = async response => {
            if (!response.url().endsWith('/api/crdt/catch-up') || !response.ok()) return;
            const body = await response.json().catch(() => null);
            for (const record of body?.result?.page?.records ?? []) {
                if (record.document.documentType === 'dropworks-contribution-v1') {
                    contributions.set(record.update.updateId, { principalId: record.append.principalId,
                        sessionId: record.append.sessionId, sequence: record.append.appendSequence, documentId: record.document.documentId });
                    continue;
                }
                if (record.document.documentType !== 'dropworks-board-v1') continue;
                boardWriters.add(record.append.principalId);
                const entry = record.update.payload.operations[0].value;
                if (entry.kind === 'accepted' && entry.event.kind === 'finish') acceptedFinishes.set(entry.source.updateId, entry);
                observedAppends.set(record.append.appendSequence, entry.kind === 'accepted' ? entry.event.kind : entry.kind);
            }
        };
        for (const page of players) page.on('response', observeAppend);
        await Promise.all(players.map(async (page, i) => {
            const board = await page.locator('#drawing').boundingBox();
            await page.mouse.move(board.x + board.width * .48, board.y + board.height * .2);
            await page.mouse.down();
            await expect(page.locator('#drawing'), 'player ' + (i + 1) + ' admits its pointer')
                .toHaveAttribute('aria-busy', 'true');
            expect(await page.locator('#drawing').evaluate(canvas => canvas.hasPointerCapture(1))).toBe(true);
            await page.mouse.move(board.x + board.width * (.5 + .04 * i), board.y + board.height * .25, { steps: 4 });
            await page.mouse.up();
        }));
        try {
            await expect.poll(() => [...observedAppends.values()].filter(kind => kind === 'finish').length,
                { message: 'All four admitted pointers must finish in durable history', timeout: 15000 }).toBe(4);
            await expect.poll(() => Promise.all(players.map(page => page.locator('#count').textContent())),
                { message: 'All four devices must display the committed drawing', timeout: 5000 })
                .toEqual(Array(4).fill('4 shapes'));
            expect(boardWriters.size).toBe(1);
            expect(new Set([...acceptedFinishes.values()].map(entry => entry.source.principalId)).size).toBe(4);
            for (const { event, source } of acceptedFinishes.values()) {
                expect(contributions.get(source.updateId)).toEqual({ principalId: source.principalId, sessionId: source.sessionId,
                    sequence: source.sequence, documentId: JSON.stringify([event.attempt, source.principalId]) });
            }
        } catch (error) {
            const devices = await Promise.all(players.map(page => page.evaluate(() => ({
                count: document.querySelector('#count').textContent,
                status: document.querySelector('#status').textContent,
                busy: document.querySelector('#drawing').getAttribute('aria-busy')
            }))));
            const appends = [...observedAppends].sort(([a], [b]) => a - b);
            throw new Error(error.message + '\nObserved drawing appends and device states: ' + JSON.stringify({ appends, devices }));
        } finally {
            for (const page of players) page.off('response', observeAppend);
        }
        await Promise.all(cpu.map(session => session.send('Emulation.setCPUThrottlingRate', { rate: 1 })));
        await Promise.all(cpu.map(session => session.detach()));
        for (const page of players.slice(1)) await page.unrouteAll({ behavior: 'wait' });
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
    } finally {
        await Promise.all(seats.flatMap(context => context.pages()).map(page => page.unrouteAll({ behavior: 'wait' })));
        await Promise.all(seats.map(context => context.close()));
    }
});
