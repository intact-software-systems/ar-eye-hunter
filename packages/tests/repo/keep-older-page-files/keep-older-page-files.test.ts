import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { keepOlderPageFiles, type OlderPageFilesReport } from '../../../../scripts/keep-older-page-files/keep-older-page-files.ts';

const DAY_MS = 86_400_000;
const FIRST_DEPLOY = Date.UTC(2026, 11, 24);
const INDEX_HTML = '<!doctype html><title>game</title>';

type SiteFiles = Record<string, string>;

/** A live site as Cloudflare serves it: a file it does not hold is answered with 200 and the start page. */
describe('keepOlderPageFiles', () => {
    let root: string;
    let server: Server;
    let live: SiteFiles;
    let unavailable: Set<string>;
    let failuresLeft: Map<string, 'refuse' | 'hang'>;

    beforeEach(async () => {
        root = await mkdtemp(path.join(tmpdir(), 'older-page-files-'));
        live = { 'index.html': INDEX_HTML };
        unavailable = new Set();
        failuresLeft = new Map();
        server = createServer((request, response) => {
            const file = decodeURIComponent(new URL(request.url ?? '/', 'http://site').pathname.slice(1));
            const failure = failuresLeft.get(file);
            failuresLeft.delete(file);
            if (failure === 'hang') {
                return;
            }
            if (failure === 'refuse') {
                response.writeHead(503).end();
                return;
            }
            response.statusCode = unavailable.has(file) || unavailable.has('*') ? 503 : 200;
            response.end(live[file] ?? INDEX_HTML);
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    });

    afterEach(async () => {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        await rm(root, { recursive: true, force: true });
    });

    /** Builds, keeps the older files, and makes the result the live site. */
    async function deploy(
        build: SiteFiles,
        nowEpochMs: number,
        { maxSiteFiles = 20_000, dropOlderFiles = false } = {}
    ): Promise<OlderPageFilesReport> {
        const siteDirectory = await mkdtemp(path.join(root, 'build-'));
        for (const [file, text] of Object.entries({ 'index.html': INDEX_HTML, ...build })) {
            await mkdir(path.dirname(path.join(siteDirectory, file)), { recursive: true });
            await writeFile(path.join(siteDirectory, file), text);
        }
        const report = await keepOlderPageFiles({
            siteDirectory,
            liveOrigin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
            dropOlderFiles,
            nowEpochMs,
            maxAgeMs: 7 * DAY_MS,
            maxSiteFiles,
            deadlineMs: 5_000,
            readTimeoutMs: 200,
            retryPausesMs: [1, 1]
        });
        live = {};
        for (const entry of await readdir(siteDirectory, { recursive: true, withFileTypes: true })) {
            if (entry.isFile()) {
                const file = path.join(entry.parentPath, entry.name);
                live[path.relative(siteDirectory, file)] = await readFile(file, 'utf8');
            }
        }
        return report;
    }

    function runProgram(siteDirectory: string, ...options: readonly string[]): Promise<{ readonly stdout: string; }> {
        return promisify(execFile)(process.execPath, [
            'scripts/keep-older-page-files/main.ts',
            siteDirectory,
            `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
            ...options
        ]);
    }

    it('serves the files of every build replaced in the last seven days, counted from when each was replaced', async () => {
        await deploy({ 'assets/lobby-a.js': 'a' }, FIRST_DEPLOY);
        // Live for ten days: a page opened just before this deployment still gets its seven days.
        await deploy({ 'assets/lobby-b.js': 'b' }, FIRST_DEPLOY + 10 * DAY_MS);
        const third = await deploy({ 'assets/lobby-c.js': 'c' }, FIRST_DEPLOY + 16 * DAY_MS);

        expect(live).toMatchObject({ 'assets/lobby-a.js': 'a', 'assets/lobby-b.js': 'b', 'assets/lobby-c.js': 'c' });
        expect(third).toEqual({ listed: true, kept: 2, keptBytes: 2, expired: 0, overLimit: 0, unreadable: [] });

        const fourth = await deploy({ 'assets/lobby-d.js': 'd' }, FIRST_DEPLOY + 17 * DAY_MS + 1);

        expect(live).not.toHaveProperty('assets/lobby-a.js');
        expect(live).toMatchObject({ 'assets/lobby-b.js': 'b', 'assets/lobby-c.js': 'c' });
        expect(fourth).toMatchObject({ kept: 2, expired: 1 });
    });

    it('starts a new count for a file that came back and was replaced again', async () => {
        await deploy({ 'assets/lobby-a.js': 'a' }, FIRST_DEPLOY);
        await deploy({ 'assets/lobby-b.js': 'b' }, FIRST_DEPLOY + DAY_MS);
        await deploy({ 'assets/lobby-a.js': 'a' }, FIRST_DEPLOY + 6 * DAY_MS);
        await deploy({ 'assets/lobby-c.js': 'c' }, FIRST_DEPLOY + 7 * DAY_MS);
        await deploy({ 'assets/lobby-d.js': 'd' }, FIRST_DEPLOY + 12 * DAY_MS);

        expect(live).toHaveProperty(['assets/lobby-a.js'], 'a');
    });

    it('serves the new build\'s own file where an older one has the same name', async () => {
        await deploy({ 'assets/shared.js': 'old', 'assets/lobby-a.js': 'a', 'favicon.svg': 'old' }, FIRST_DEPLOY);

        const report = await deploy({ 'assets/shared.js': 'new', 'favicon.svg': 'new' }, FIRST_DEPLOY + DAY_MS);

        expect(live).toMatchObject({ 'index.html': INDEX_HTML, 'assets/shared.js': 'new', 'favicon.svg': 'new' });
        expect(report).toMatchObject({ kept: 1 });
    });

    it.each([
        'index.html',
        '_headers',
        '_redirects',
        '_worker.js',
        'seat-alert-worker.js',
        '/assets/a.js',
        'assets/_headers/../../_headers',
        'assets/..',
        'assets/../index.html',
        'assets/../../escaped.js',
        'assets/%2e%2e/index.html',
        'assets\\..\\index.html',
        'https://elsewhere.test/a.js'
    ])('trusts nothing in a list that names %s', async (name) => {
        await deploy({ 'assets/lobby-a.js': 'a' }, FIRST_DEPLOY);
        const list = JSON.parse(live['older-page-files.json']);
        list.files.push({ ...list.files[0], path: name });
        live['older-page-files.json'] = JSON.stringify(list);

        const report = await deploy({ 'assets/lobby-b.js': 'b' }, FIRST_DEPLOY + DAY_MS);

        expect(report).toMatchObject({ listed: false, kept: 0 });
        expect(live).toEqual({
            'index.html': INDEX_HTML,
            'assets/lobby-b.js': 'b',
            'older-page-files.json': expect.any(String)
        });
        expect(await readdir(root)).not.toContain('escaped.js');
    });

    it('leaves out a file whose content is not what the list says', async () => {
        await deploy({ 'assets/lobby-a.js': 'a', 'assets/town-a.js': 'town' }, FIRST_DEPLOY);
        delete live['assets/lobby-a.js'];

        const report = await deploy({ 'assets/lobby-b.js': 'b' }, FIRST_DEPLOY + DAY_MS);

        expect(live).not.toHaveProperty('assets/lobby-a.js');
        expect(live).toHaveProperty(['assets/town-a.js'], 'town');
        expect(report).toMatchObject({ kept: 1, unreadable: ['assets/lobby-a.js'] });
    });

    it.each([
        ['has no list yet and answers with its start page', () => delete live['older-page-files.json']],
        ['holds a broken list', () => (live['older-page-files.json'] = '{"version":1,"files":[{"path":7}]}')],
        ['cannot be reached', () => unavailable.add('*')]
    ])('deploys the new build alone when the live site %s, and starts keeping from there', async (_case, breakSite) => {
        await deploy({ 'assets/lobby-a.js': 'a' }, FIRST_DEPLOY);
        breakSite();

        const report = await deploy({ 'assets/lobby-b.js': 'b' }, FIRST_DEPLOY + DAY_MS);

        expect(report).toEqual({ listed: false, kept: 0, keptBytes: 0, expired: 0, overLimit: 0, unreadable: [] });
        expect(live).not.toHaveProperty('assets/lobby-a.js');

        unavailable.clear();
        await deploy({ 'assets/lobby-c.js': 'c' }, FIRST_DEPLOY + 2 * DAY_MS);
        expect(live).toHaveProperty(['assets/lobby-b.js'], 'b');
    });

    it.each(['refuse', 'hang'] as const)('reads again when the live site is slow or refuses once (%s)', async (failure) => {
        await deploy({ 'assets/lobby-a.js': 'a' }, FIRST_DEPLOY);
        failuresLeft = new Map([['older-page-files.json', failure], ['assets/lobby-a.js', failure]]);

        const report = await deploy({ 'assets/lobby-b.js': 'b' }, FIRST_DEPLOY + DAY_MS);

        expect(report).toMatchObject({ listed: true, kept: 1, unreadable: [] });
        expect(live).toHaveProperty(['assets/lobby-a.js'], 'a');
    });

    it('waits longer than a short outage of the live site before it gives the older files up', async () => {
        await deploy({ 'assets/lobby-a.js': 'a' }, FIRST_DEPLOY);
        const siteDirectory = await mkdtemp(path.join(root, 'build-'));
        await mkdir(path.join(siteDirectory, 'assets'));
        unavailable.add('*');
        setTimeout(() => unavailable.clear(), 700);

        const { stdout } = await runProgram(siteDirectory);

        expect(stdout).toMatch(/^Kept 1 older files/u);
    });

    it('publishes the new build alone when told to drop the older files, and keeps that build afterwards', async () => {
        await deploy({ 'assets/lobby-a.js': 'a' }, FIRST_DEPLOY);
        await deploy({ 'assets/lobby-b.js': 'b' }, FIRST_DEPLOY + DAY_MS);
        await deploy({ 'assets/lobby-c.js': 'c' }, FIRST_DEPLOY + 2 * DAY_MS, { dropOlderFiles: true });

        expect(Object.keys(live).sort()).toEqual(['assets/lobby-c.js', 'index.html', 'older-page-files.json']);

        await deploy({ 'assets/lobby-d.js': 'd' }, FIRST_DEPLOY + 3 * DAY_MS);

        expect(live).toHaveProperty(['assets/lobby-c.js'], 'c');
        expect(live).not.toHaveProperty('assets/lobby-b.js');
    });

    it('drops the older files when the program is started with that option', async () => {
        await deploy({ 'assets/lobby-a.js': 'a' }, FIRST_DEPLOY);
        const siteDirectory = await mkdtemp(path.join(root, 'build-'));

        const { stdout } = await runProgram(siteDirectory, '--drop-older-files');

        expect(stdout).toMatch(/^::warning::Deploying without older files, as asked/u);
        expect(await readdir(siteDirectory)).toEqual(['older-page-files.json']);
    });

    it('ends well with a warning in the job when the live site has no list', async () => {
        const siteDirectory = await mkdtemp(path.join(root, 'build-'));

        const { stdout } = await runProgram(siteDirectory);

        expect(stdout).toMatch(/^::warning::.*Deploying without older files/u);
        expect(await readdir(siteDirectory)).toEqual(['older-page-files.json']);
    });

    it('lists the new build even when copying the older files breaks off', async () => {
        await deploy({ 'assets/lobby-a.js': 'a' }, FIRST_DEPLOY);

        // A folder where an older file belongs makes the copy fail, as a full disk would.
        await expect(deploy({ 'assets/lobby-a.js/part.js': 'b', 'assets/lobby-b.js': 'b' }, FIRST_DEPLOY + DAY_MS))
            .rejects.toThrow();

        const lists = await Promise.all((await readdir(root)).map((name) => readFile(path.join(root, name, 'older-page-files.json'), 'utf8')));
        expect(lists.filter((list) => list.includes('assets/lobby-b.js'))).toHaveLength(1);
    });

    it('drops the files replaced longest ago when the site would hold more files than its limit', async () => {
        await deploy({ 'assets/lobby-a.js': 'a' }, FIRST_DEPLOY);
        await deploy({ 'assets/lobby-b.js': 'b' }, FIRST_DEPLOY + DAY_MS);
        // index.html, the list, the new file and one older file.
        const report = await deploy({ 'assets/lobby-c.js': 'c' }, FIRST_DEPLOY + 2 * DAY_MS, { maxSiteFiles: 4 });

        expect(Object.keys(live).sort()).toEqual([
            'assets/lobby-b.js',
            'assets/lobby-c.js',
            'index.html',
            'older-page-files.json'
        ]);
        expect(report).toMatchObject({ kept: 1, overLimit: 1 });
    });
});
