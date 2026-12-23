import {
    expect,
    test,
    type Page
} from '@playwright/test';

import type { SearchRequest } from '../src/computer-match.tsx';
import type { Position } from '../src/hex/hex.ts';
import {
    play,
    readBoard,
    reconnect,
    startTable
} from './players.ts';

test('Blue can swap the computer opening by keyboard and start a fresh game as Red', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /\bHex\b/ }).click();
    await page.getByText('How to play').click();
    await expect(page.getByText(/Red at D6 becomes Blue at F4/)).toBeVisible();
    await page.getByRole('button', { name: 'Blue' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const board = page.getByRole('group', { name: 'Hex board' });
    await expect(board.getByRole('button')).toHaveCount(121);
    await expect(page.locator('canvas')).toBeVisible();
    const swap = page.getByRole('button', { name: 'Swap opening' });
    await expect(swap).toBeEnabled();
    const moves = page.getByRole('listitem');
    const opening = await moves.first().innerText();
    const columns = 'ABCDEFGHIJK';
    const target = columns[Number(opening.slice(1)) - 1] + (columns.indexOf(opening[0]) + 1);
    await expect(page.getByText('Replace Red at ' + opening + ' with Blue at ' + target + '. Red moves next.'))
        .toBeVisible();
    await swap.press('Enter');
    await expect(moves).toHaveText([opening, 'Swap ' + opening + ' → ' + target, /^[A-K]\d+$/]);
    await expect(board.getByRole('button', { name: target + ' Blue' })).toBeVisible();
    await expect(swap).toBeHidden();

    await page.getByRole('button', { name: 'Resign', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
    await expect(page.getByText('You lost')).toBeVisible();
    await expect(page.getByText(/Winning chain/)).toBeHidden();
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByText('You · Red')).toBeVisible();
    await expect(moves).toHaveCount(0);
    await expect(board.getByRole('button', { name: /empty available$/ })).toHaveCount(121);
    await board.getByRole('button', { name: 'A1 empty available' }).press('ArrowDown');
    await expect(board.getByRole('button', { name: 'A2 empty available' })).toBeFocused();
    await page.keyboard.press('Space');
    await expect(moves).toHaveText(['A2', /./]);
});

test.describe('portrait touch with WebGL unavailable', () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    test.beforeEach(async ({ page }) => {
        await page.addInitScript(() => {
            const getContext = HTMLCanvasElement.prototype.getContext;
            Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
                value: function (
                    this: HTMLCanvasElement,
                    kind: string,
                    attributes?: WebGLContextAttributes | CanvasRenderingContext2DSettings
                ) {
                    return kind.startsWith('webgl') ? null : getContext.call(this, kind, attributes);
                }
            });
        });
    });

    test('zooming and panning leaves corner, edge and centre selection to taps', async ({ page }) => {
        await page.goto('/');
        await page.getByRole('button', { name: /\bHex\b/ }).tap();
        await page.getByRole('button', { name: /Start game/ }).tap();
        const board = page.getByRole('group', { name: 'Hex board' });
        const center = board.getByRole('button', { name: 'F6 empty available' });
        const width = (await center.boundingBox())!.width;
        await page.getByRole('button', { name: 'Zoom in' }).tap();
        await center.scrollIntoViewIfNeeded();
        const box = (await center.boundingBox())!;
        expect(box.width).toBeGreaterThan(width);
        const touch = await page.context().newCDPSession(page);
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 80, y }] });
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await expect.poll(async () => (await center.boundingBox())?.x).toBeLessThan(box.x);
        await page.getByRole('button', { name: 'Fit board' }).tap();
        await expect(page.getByRole('listitem')).toHaveCount(0);
        await expect(page.locator('canvas')).toBeHidden();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
        for (const name of [/^F6 empty available$/, /^(A6|K6) empty available$/, /^(A1|K1|A11|K11) empty available$/]) {
            const target = board.getByRole('button', { name }).first();
            const cell = (await target.getAttribute('aria-label'))!.split(' ')[0];
            const moves = page.getByRole('listitem');
            const next = await moves.count();
            await target.tap();
            await expect(moves.nth(next)).toHaveText(cell);
            await expect(page.getByText('Your turn', { exact: true })).toBeVisible();
        }
    });

    test('finish as both colours with API access blocked and a clean rematch', async ({ page }) => {
        test.setTimeout(120000);
        await page.route('/api/**', (route) => route.abort());
        await page.goto('/');
        await page.getByRole('button', { name: /\bHex\b/ }).tap();
        await page.getByRole('button', { name: 'Easy' }).tap();
        await page.getByRole('button', { name: /Start game/ }).tap();
        await finishHex(page);
        await page.getByRole('button', { name: 'Rematch' }).tap();
        await expect(page.getByText('You · Blue')).toBeVisible();
        await expect(page.getByRole('listitem')).toHaveCount(1);
        await expect(page.getByRole('button', { name: 'Swap opening' })).toBeEnabled();
        await finishHex(page);
    });
});

async function finishHex(page: Page) {
    const board = page.getByRole('group', { name: 'Hex board' });
    const available = board.getByRole('button', { name: / available$/ });
    const result = page.getByRole('button', { name: 'Rematch' });
    for (let turn = 0; turn < 61; turn++) {
        await expect(available.first().or(result)).toBeVisible();
        if (await result.isVisible()) {
            break;
        }
        await available.first().tap();
    }
    await expect(result).toBeVisible();
    await expect(page.getByText(/^You won$|^You lost$/)).toBeVisible();
    await expect(available).toHaveCount(0);
    const chain = page.getByText(/^Winning chain/);
    await expect(chain).toBeVisible();
    const cells = (await chain.innerText()).replace(/^Winning chain · /, '').split(' → ');
    expect(cells.length).toBeGreaterThanOrEqual(11);
    const winner = await page.getByText(/Red connected/).isVisible() ? 'Red' : 'Blue';
    for (const cell of cells) {
        await expect(board.getByRole('button', { name: cell + ' ' + winner, exact: true })).toHaveAccessibleDescription(
            /Winning chain/
        );
    }
    const moves = page.getByRole('listitem');
    expect(await moves.count()).toBeGreaterThanOrEqual(21);
    expect(cells).toContain(await moves.last().innerText());
    await expect(page.locator('canvas')).toBeHidden();
}

test('a silent search recovers once and leaving rejects the delayed opening in the next game', async ({ page }) => {
    await page.clock.install();
    await page.addInitScript(() => {
        const NativeWorker = window.Worker;
        let attempts = 0;
        window.Worker = class extends NativeWorker {
            override postMessage(request: SearchRequest<Position>) {
                attempts++;
                if (attempts > 2) {
                    super.postMessage(request);
                    return;
                }
                const reply = this.onmessage;
                const data = { id: request.id, revision: request.revision, seat: 0, action: 58 };
                window.addEventListener('late-opening-' + attempts, () => {
                    reply?.call(this, new MessageEvent('message', { data }));
                }, { once: true });
                document.body.dataset.heldWorker = String(attempts);
            }
        };
    });
    await page.goto('/');
    await page.getByRole('button', { name: /\bHex\b/ }).click();
    await page.getByRole('button', { name: 'Blue' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await expect(page.locator('body')).toHaveAttribute('data-held-worker', '1');
    await page.clock.fastForward(10000);
    await expect(page.locator('body')).toHaveAttribute('data-held-worker', '2');
    await page.evaluate(() => window.dispatchEvent(new Event('late-opening-1')));
    await expect(page.getByText('Retrying computer move…')).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(0);
    await page.getByRole('button', { name: 'Game library' }).click();
    await page.getByRole('button', { name: /\bHex\b/ }).first().click();
    await page.getByRole('button', { name: 'Red' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.evaluate(() => window.dispatchEvent(new Event('late-opening-2')));
    await page.getByRole('button', { name: 'A1 empty available' }).click();
    await expect(page.getByRole('listitem')).toHaveText(['A1', /./]);
    await expect(page.getByText('Your turn', { exact: true })).toBeVisible();
});

test('Hex friends recover a swap, connect both blue edges, then decline a swap after reversing seats', async ({ browser }) => {
    test.setTimeout(120000);
    const host = await browser.newPage();
    const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await guest.addInitScript(() => {
        let dropReplies = false;
        window.addEventListener('drop-replies', () => {
            dropReplies = true;
        }, { once: true });
        window.addEventListener('offline', () => {
            dropReplies = false;
        }, { once: true });
        function interrupt(channel: EventTarget) {
            channel.addEventListener('message', (event) => {
                if (dropReplies) {
                    event.stopImmediatePropagation();
                }
            }, { capture: true });
        }
        window.WebSocket = class extends WebSocket {
            constructor(url: string | URL, protocols?: string | string[]) {
                super(url, protocols);
                interrupt(this);
            }
        };
        window.RTCPeerConnection = class extends RTCPeerConnection {
            constructor(configuration?: RTCConfiguration) {
                super(configuration);
                this.addEventListener('datachannel', (event) => interrupt(event.channel));
            }
            override createDataChannel(label: string, options?: RTCDataChannelInit) {
                const channel = super.createDataChannel(label, options);
                interrupt(channel);
                return channel;
            }
        };
    });
    await startTable(host, guest, /\bHex\b/);
    await expect(host.getByText('You · Red')).toBeVisible();
    await expect(guest.getByText('You · Blue')).toBeVisible();
    await play(host, ['D6']);
    await expect(guest.getByText('Replace Red at D6 with Blue at F4. Red moves next.')).toBeVisible();
    await guest.evaluate(() => window.dispatchEvent(new Event('drop-replies')));
    await guest.getByRole('button', { name: 'Swap opening' }).click();
    const history = ['D6', 'Swap D6 → F4'];
    await expect(host.getByRole('listitem')).toHaveText(history);
    await expect(guest.getByRole('listitem')).toHaveText(['D6']);
    await expect(guest.getByText('Waiting for the host to confirm…')).toBeVisible();
    await reconnect(guest);
    await expect(guest.getByText('Friend’s turn', { exact: true })).toBeVisible();
    await expect(host.getByText('Your turn', { exact: true })).toBeVisible();
    await expect(guest.getByRole('listitem')).toHaveText(history);
    const board = await readBoard(host, 'Hex board', 121);
    expect(await readBoard(guest, 'Hex board', 121)).toEqual(board);
    expect(board.filter((cell) => !cell?.endsWith(' empty'))).toEqual(['F4 Blue']);
    await expect(guest.getByRole('button', { name: 'A1 empty' })).toBeDisabled();

    const chain = ['A4', 'B4', 'C4', 'D4', 'E4', 'F4', 'G4', 'H4', 'I4', 'J4', 'K4'];
    for (const [index, cell] of chain.filter((cell) => cell !== 'F4').entries()) {
        const red = 'K' + (index < 3 ? index + 1 : index + 2);
        await play(host, [red]);
        await play(guest, [cell]);
        history.push(red, cell);
    }
    await expect(host.getByText('You lost')).toBeVisible();
    await expect(guest.getByText('You won')).toBeVisible();
    for (const player of [host, guest]) {
        await expect(player.getByRole('listitem')).toHaveText(history);
        await expect(player.getByText('Winning chain · ' + chain.join(' → '))).toBeVisible();
        await expect(player.getByRole('button', { name: / available$/ })).toHaveCount(0);
        await player.getByRole('button', { name: 'Rematch', exact: true }).click();
    }

    await expect(guest.getByText('You · Red')).toBeVisible();
    await expect(guest.getByRole('button', { name: /empty available$/ })).toHaveCount(121);
    await play(guest, ['D6']);
    await expect(host.getByRole('button', { name: 'Swap opening' })).toBeEnabled();
    await play(host, ['F4']);
    await play(guest, ['G3']);
    await expect(host.getByRole('listitem')).toHaveText(['D6', 'F4', 'G3']);
    await expect(host.getByRole('button', { name: 'Swap opening' })).toBeHidden();
    await host.getByRole('button', { name: 'Resign', exact: true }).click();
    await host.getByRole('button', { name: 'Confirm resignation' }).click();
    await expect(guest.getByText('You won')).toBeVisible();
    await expect(guest.getByText('Resignation')).toBeVisible();
    await expect(guest.getByText(/Winning chain/)).toBeHidden();
    await guest.close();
    await host.close();
});
