import {
    expect,
    test,
    type Page
} from '@playwright/test';

import type { SearchRequest } from '../src/computer-match.tsx';
import type { TurnState } from '../src/table-match.ts';
import { checkersTitle } from './players.ts';

test('play by keyboard, recover the board, resign and swap sides', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: checkersTitle }).click();
    await page.getByRole('button', { name: 'Easy' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    const square = (name: string) => page.getByRole('button', { name: new RegExp('^' + name + ' ') });
    await square('c3').press('Enter');
    await square('d4').press('Space');
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await expect(page.getByText('Your turn')).toBeVisible();
    const lastMove = await page.getByRole('listitem').last().innerText();
    await expect(page.getByRole('status')).toContainText('Last move: ' + lastMove);
    const canvas = page.locator('canvas');
    await expect(canvas).toBeVisible();
    await canvas.evaluate((node) => {
        const extension = (node as HTMLCanvasElement).getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
        node.addEventListener('test-restore-context', () => extension.restoreContext(), { once: true });
        extension.loseContext();
    });
    await expect(canvas).toBeHidden();
    await canvas.evaluate((node) => {
        node.dispatchEvent(new Event('test-restore-context'));
    });
    await expect(canvas).toBeVisible();
    await page.getByRole('button', { name: 'Resign', exact: true }).click();
    await page.getByText('Confirm resignation').click();
    await page.getByText('Rematch').click();
    await expect(page.getByRole('listitem')).toHaveCount(1);
    await expect(page.getByText('You · Ivory')).toBeVisible();
    await expect(page.getByText('Your turn')).toBeVisible();
    await page.getByRole('button', { name: /ivory available$/ }).first().click();
    await page.getByRole('button', { name: /empty available$/ }).first().click();
    await expect(page.getByRole('listitem')).toHaveCount(3);
});
test('touch play and leaving during computer search', async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await holdWorkerRequests(page, 1);
    await page.goto('/');
    await page.getByRole('button', { name: checkersTitle }).tap();
    await page.getByText('Hard', { exact: true }).tap();
    await page.getByText('Ivory', { exact: true }).tap();
    await page.getByRole('button', { name: /Start game/ }).tap();
    await expect(page.getByText('Thinking…')).toBeVisible();
    await expect(page.locator('body')).toHaveAttribute('data-held-worker', '1');
    await page.getByRole('button', { name: 'Game library' }).tap();
    await page.getByRole('button', { name: /Reversi/ }).tap();
    await page.getByRole('button', { name: /Start game/ }).tap();
    await page.getByRole('button', { name: /^c4 / }).tap();
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await expect(page.locator('canvas')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await page.close();
});

for (
    const { game, scene, level, choices, opening, pieces } of [
        { game: 'Checkers', scene: 'checkers', level: 'Easy', choices: 4, opening: ['a3', 'b4'], pieces: 24 },
        { game: 'Nine Men’s Morris', scene: 'morris', level: 'Medium', choices: 24, opening: ['a7'], pieces: 2 },
        { game: 'Reversi', scene: 'reversi', level: 'Hard', choices: 4, opening: ['c4'], pieces: 6 },
        { game: 'Four in a Row', scene: 'four-in-a-row', level: 'Medium', choices: 7, opening: ['Column 4'], pieces: 2 }
    ]
) {
    test('finish ' + game + ' with only the accessible board', async ({ page }) => {
        test.setTimeout(120000);
        await page.setViewportSize({ width: 390, height: 844 });
        await page.route('**/' + scene + '-scene.ts*', (route) => route.abort());
        await page.goto('/');
        await page.getByRole('button', { name: game === 'Checkers' ? checkersTitle : game }).click();
        await page.getByRole('button', { name: level }).click();
        await page.getByRole('button', { name: /Start game/ }).click();
        const available = page.getByRole('button', { name: / available$/ });
        const result = page.getByRole('button', { name: 'Rematch' });
        await expect(page.locator('canvas')).toBeHidden();
        await expect(available).toHaveCount(choices);
        const board = page.getByRole('group', { name: game + ' board' });
        for (const point of opening) {
            await board.getByRole('button', { name: new RegExp('^' + point + ' ') }).click();
        }
        await expect(page.getByRole('listitem')).toHaveCount(2);
        await expect(board.locator('button i:visible')).toHaveCount(pieces);

        for (let step = 0; step < 500; step++) {
            await expect(available.first().or(result)).toBeVisible();
            if (await result.isVisible()) {
                break;
            }
            await available.first().click();
        }
        await expect(result).toBeVisible();
        await expect(page.getByRole('status')).toContainText(/You won|You lost|Draw/);
    });
}

async function openGo(page: Page) {
    await page.goto('/');
    await page.getByRole('button', { name: /9×9 Go/ }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.getByLabel('E5, empty').click();
}

test('a loaded Go opponent keeps playing when Wi-Fi drops between turns', async ({ page }) => {
    await openGo(page);
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await page.context().setOffline(true);
    await page.getByRole('button', { name: 'Pass' }).click();
    await expect(page.getByRole('listitem')).toHaveCount(4, { timeout: 3000 });
    await expect(page.getByText('Your turn')).toBeVisible();
});

test('a silent Go worker is replaced and the computer finishes the same turn', async ({ page }) => {
    await page.clock.install();
    await holdWorkerRequests(page, 1);
    await openGo(page);
    await expect(page.locator('body')).toHaveAttribute('data-held-worker', '1');
    await page.clock.fastForward(10_000);
    await expect(page.getByText('Your turn')).toBeVisible({ timeout: 3000 });
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await expect(page.getByLabel('E5, Black')).toBeVisible();
});

test('two silent searches offer a retry without accepting a late computer move', async ({ page }) => {
    await page.clock.install();
    await holdWorkerRequests(page, 2);
    await page.goto('/');
    await page.getByRole('button', { name: checkersTitle }).click();
    await page.getByRole('button', { name: 'Ivory' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await expect(page.locator('body')).toHaveAttribute('data-held-worker', '1');
    await page.clock.fastForward(10_000);
    await expect(page.getByRole('status')).toContainText('Retrying computer move…', { timeout: 2000 });
    await page.evaluate(() => window.dispatchEvent(new Event('late-opening-1')));
    await page.clock.fastForward(10_000);
    await expect(page.getByText('Search interrupted')).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(0);
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByText('Your turn')).toBeVisible();
    await expect(page.getByRole('listitem')).toHaveCount(1);
});

test('retry a failed search and ignore a queued worker error after rematch', async ({ page }) => {
    await page.clock.install();
    await holdWorkerRequests(page, 2);
    await page.goto('/');
    await page.getByRole('button', { name: checkersTitle }).click();
    await page.getByRole('button', { name: 'Easy' }).click();
    await page.getByRole('button', { name: /Start game/ }).click();
    await page.getByRole('button', { name: /^c3 / }).click();
    await page.getByRole('button', { name: /^d4 / }).click();
    await expect(page.locator('body')).toHaveAttribute('data-held-worker', '1');
    await page.evaluate(() => window.dispatchEvent(new Event('worker-error-1')));
    await expect(page.getByText('Search interrupted')).toBeVisible();
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.locator('body')).toHaveAttribute('data-held-worker', '2');
    await expect(page.getByText('Thinking…')).toBeVisible();
    await page.getByRole('button', { name: 'Resign', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm resignation' }).click();
    await page.getByRole('button', { name: 'Rematch' }).click();
    await expect(page.getByRole('listitem')).toHaveCount(1);
    await expect(page.getByText('Your turn')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('worker-error-2')));
    await page.clock.fastForward(30_000);
    await expect(page.getByText('Your turn')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);
});

async function holdWorkerRequests(page: Page, count: number) {
    await page.addInitScript((count) => {
        let created = 0;
        const NativeWorker = window.Worker;
        window.Worker = class extends NativeWorker {
            readonly sequence = ++created;

            override postMessage(message: SearchRequest<TurnState<number>>) {
                if (this.sequence > count) {
                    super.postMessage(message);
                    return;
                }
                const queuedError = this.onerror;
                const queuedMove = this.onmessage;
                window.addEventListener('late-opening-' + this.sequence, () => {
                    const data = {
                        id: message.id,
                        revision: message.revision,
                        seat: message.position.side,
                        action: ['a3', 'b4']
                    };
                    queuedMove?.call(this, new MessageEvent('message', { data }));
                }, { once: true });
                window.addEventListener('worker-error-' + this.sequence, () => {
                    queuedError?.call(this, new ErrorEvent('error'));
                }, { once: true });
                document.body.dataset.heldWorker = String(this.sequence);
            }
        };
    }, count);
}
