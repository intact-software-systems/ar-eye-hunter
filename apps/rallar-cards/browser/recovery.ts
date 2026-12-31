import { expect, type Page, type Request } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export class Recovery {
    private process: ChildProcess | undefined;
    private readonly key = randomBytes(32).toString('hex');
    private readonly directory = mkdtempDisposableSync(join(tmpdir(), 'rallar-hearts-'));

    async dispose() {
        await this.stop();
        this.directory.remove();
    }

    async start() {
        const child = spawn('bun', ['run', '--no-env-file', 'server/recovery-api.ts'], {
            env: {
                ...process.env,
                RALLAR_AUTH_CREDENTIAL_SECRET: this.key,
                RALLAR_PGLITE_DATA_DIR: this.directory.path
            },
            stdio: 'ignore'
        });
        this.process = child;
        await expect.poll(async () => {
            if (child.exitCode !== null) {
                throw new Error('Recovery API exited');
            }
            return fetch('http://127.0.0.1:18381/api/config').then((response) => response.ok, () => false);
        }, { timeout: 60000 }).toBe(true);
    }
    private async stop() {
        const child = this.process;
        if (child && child.exitCode === null && child.signalCode === null) {
            const stopped = once(child, 'exit');
            child.kill('SIGTERM');
            await stopped;
        }
    }
    async restartServer() {
        await this.stop();
        await this.start();
    }

    async restart(pages: readonly Page[]) {
        const urls = pages.map((page) => page.url());
        await Promise.all(pages.map((page) => page.goto('about:blank')));
        await this.restartServer();
        for (const [index, page] of pages.entries()) {
            await page.goto(urls[index]);
            await expect(page.getByText(/players connected/)).toBeVisible({ timeout: 40000 });
        }
    }

    async finish(players: readonly Page[], watcher: Page) {
        const last = await selectFinalCard(players);
        const lost = loseConfirmation(last);
        await last.getByRole('button', { name: 'Play card' }).click();
        const request = await lost;
        await expect(last.getByText(/No confirmation/)).toBeVisible();
        await this.restart([...players, watcher]);
        const retry = await last.request.fetch(request);
        expect(await retry.json()).toEqual({ revision: 57, error: null });
        await expect(watcher.getByText(/South wins/)).toBeVisible();
        await expect(watcher.getByText('26 / 101', { exact: false })).toBeVisible();
        await expect(watcher.getByRole('button', { name: 'Play again' })).toHaveCount(0);
        await Promise.all(players.map((page) => page.getByRole('button', { name: 'Play again' }).click()));
        await players[0].getByRole('button', { name: 'Start rematch' }).click();
        for (const page of players) {
            await expect(page.getByRole('group', { name: 'Your hand' }).getByRole('button')).toHaveCount(13);
            await expect(page.getByText('0 / 0', { exact: false })).toHaveCount(4);
        }
    }
}

export async function finishUninterruptedHand(players: readonly Page[], mode: 'court' | 'standalone' = 'court') {
    const last = await selectFinalCard(players);
    await last.getByRole('button', { name: 'Play card' }).click();
    await expect(last.getByText(/South wins/)).toBeVisible();
    const rematch = last.getByRole('button', { name: 'Play again' });
    if (mode === 'standalone') {
        await expect(rematch).toBeEnabled();
    }
    else {
        await expect(rematch).toHaveCount(0);
    }
}

async function selectFinalCard(players: readonly Page[]) {
    const ordered: Page[] = [];
    for (const seat of ['South', 'West', 'North', 'East']) {
        const player = await Promise.any(players.map(async (page) => {
            await page.getByText('You are ' + seat, { exact: false }).waitFor({ timeout: 10000 });
            return page;
        }));
        ordered.push(player);
    }
    for (let move = 4; move < 51; move++) {
        const page = ordered[move % 4];
        await chooseFirst(page);
        await page.getByRole('button', { name: 'Play card' }).click();
    }
    const last = ordered[3];
    await chooseFirst(last);
    return last;
}

async function chooseFirst(page: Page) {
    await page.getByText('Your turn', { exact: true }).waitFor({ timeout: 25000 });
    await page.getByRole('group', { name: 'Your hand' }).getByRole('button').first().click();
}

async function loseConfirmation(page: Page) {
    const lost = Promise.withResolvers<Request>();
    await page.route('**/api/games/**/requests/*', async (route) => {
        try {
            const response = await route.fetch();
            expect(await response.json()).toEqual({ revision: 57, error: null });
            await route.abort();
            lost.resolve(route.request());
        }
        catch (error) {
            lost.reject(error);
        }
    }, { times: 1 });
    return lost.promise;
}
