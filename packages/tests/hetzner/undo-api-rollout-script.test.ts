import { existsSync } from 'node:fs';
import { readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { TestContext } from 'vitest';

import { createControllerHost, GOOD_RUN, type ControllerHost } from './create-controller-host.ts';

// Each test runs the whole rollout script two to five times, with real git and openssl, at 1.0 to 1.5 s a run.
vi.setConfig({ testTimeout: 40_000 });

const apiServices = ['rallar-api-v1.service', 'rallar-api-v1-2.service', 'rallar-api-v1-3.service'];
const everyApiServer = (build: string) => Object.fromEntries(apiServices.map((service) => [service, build]));
const migration = 'apps/api-v1/prisma/migrations/20270101120000_more/migration.sql';

interface ApiHistory {
    readonly host: ControllerHost;
    /** The commit of each name, in the order of their rollouts. */
    readonly commits: readonly string[];
}

/** An API host on which a build of each name completed its rollout. The build before them has no note. */
async function createHistory(context: TestContext, names: readonly string[]): Promise<ApiHistory> {
    const host = await createControllerHost(context, 'api');
    const commits: string[] = [];
    for (const name of names) {
        commits.push(await host.merge(name, true));
        await host.rollOut(GOOD_RUN);
    }
    return { host, commits };
}

describe('the undo of an API rollout', () => {
    it('returns to the rollout before, and a second one goes further back', async (context) => {
        const { host, commits } = await createHistory(context, ['good', 'fine', 'bad']);

        const first = await host.undo('undo', GOOD_RUN);

        expect(await host.readStartableBuilds()).toEqual(everyApiServer('fine'));
        expect(first.stdout).toContain('First repair `main`, then start this workflow with `release the hold`');
        expect(first.stdout).toContain(`RALLAR_RUN_SUMMARY=The API went back from \`${commits[2]}\` to \`${commits[1]}\`.`);
        await host.undo('undo', GOOD_RUN);
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('good'));
        await expect(host.undo('undo', GOOD_RUN)).rejects.toMatchObject({ stdout: expect.stringContaining('Nothing was changed') });
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('good'));
    });

    it.for([
        { case: 'no rollout is noted', names: [] },
        { case: 'only the running one is noted', names: ['good'] }
    ])('changes nothing and holds nothing when $case', async ({ names }, context) => {
        const { host } = await createHistory(context, names);
        const before = await host.readRunningBuildDir();

        await expect(host.undo('undo', GOOD_RUN)).rejects.toMatchObject({
            stdout: expect.stringContaining('RALLAR_RUN_SUMMARY=There is no earlier rollout to go back to. Nothing was changed')
        });

        expect(await host.readRunningBuildDir()).toBe(before);
        await host.merge('next', true);
        await host.rollOut(GOOD_RUN);
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('next'));
    });

    it('returns to the last completed rollout when the newest one never completed', async (context) => {
        const { host } = await createHistory(context, ['good', 'fine']);
        await host.merge('bad', true);
        await host.interceptCommand('systemctl', `[[ "$*" != 'enable --now '*'rallar-api-v1-2.service'* || ! -e "${host.temporaryDir}/breaks" ]] || exit 1`);
        await writeFile(path.join(host.temporaryDir, 'breaks'), '');
        await expect(host.rollOut({ ...GOOD_RUN, environment: {} })).rejects.toThrow();
        await host.removeTemporaryFile('breaks');
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('bad'));

        await host.undo('undo', GOOD_RUN);

        expect(await host.readStartableBuilds()).toEqual(everyApiServer('fine'));
    });

    it('passes by a build that is not on main', async (context) => {
        const { host } = await createHistory(context, ['good', 'fine']);
        await host.git(['-C', host.sourceDir, 'switch', '--quiet', '--create', 'trial']);
        await host.merge('trial', true);
        await host.rollOut({ ...GOOD_RUN, environment: { RALLAR_REPO_REF: 'trial' } });
        await host.git(['-C', host.sourceDir, 'switch', '--quiet', 'main']);
        await host.merge('bad', true);
        await host.rollOut(GOOD_RUN);

        await host.undo('undo', GOOD_RUN);

        expect(await host.readStartableBuilds()).toEqual(everyApiServer('fine'));
    });

    it.for([
        { case: 'the builds before', names: ['old', 'good', 'bad'], isLastCompleted: true },
        { case: 'no other build before', names: ['good', 'bad'], isLastCompleted: true },
        { case: 'a bad build that never completed', names: ['old', 'good'], isLastCompleted: false }
    ])('completes the same undo when it failed after the units changed, with $case', async ({ names, isLastCompleted }, context) => {
        const { host } = await createHistory(context, names);
        await host.interceptCommand('systemctl', `[[ "$*" != 'enable --now '*'rallar-api-v1-2.service'* || ! -e "${host.temporaryDir}/breaks" ]] || exit 1`);
        await writeFile(path.join(host.temporaryDir, 'breaks'), '');
        if (!isLastCompleted) {
            await host.merge('bad', true);
            await expect(host.rollOut(GOOD_RUN)).rejects.toThrow();
        }
        const left = await host.git(['-C', host.sourceDir, 'rev-parse', 'HEAD']);
        await expect(host.undo('undo', GOOD_RUN)).rejects.toMatchObject({ stdout: expect.stringContaining('The undo failed') });
        await host.removeTemporaryFile('breaks');
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('good'));

        const { stdout } = await host.undo('undo', GOOD_RUN);

        expect(stdout).toContain(`RALLAR_RUN_SUMMARY=The API went back from \`${left}\``);
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('good'));
        if (names.length === 3) {
            await host.undo('undo', GOOD_RUN);
            expect(await host.readStartableBuilds()).toEqual(everyApiServer('old'));
        }
    });

    it('completes the same undo when only the status after it failed', async (context) => {
        const { host } = await createHistory(context, ['older', 'good', 'bad']);
        await host.interceptCommand('free', `[[ ! -e "${host.temporaryDir}/breaks" ]] || exit 1`);
        await writeFile(path.join(host.temporaryDir, 'breaks'), '');
        await expect(host.undo('undo', GOOD_RUN)).rejects.toMatchObject({ stdout: expect.stringContaining('which completes the same undo') });
        await host.removeTemporaryFile('breaks');

        await host.undo('undo', GOOD_RUN);

        expect(await host.readStartableBuilds()).toEqual(everyApiServer('good'));
    });

    it.for([
        { case: 'after the units changed', releaseFails: false, undoFails: 'later' },
        { case: 'before the units changed', releaseFails: false, undoFails: 'early' },
        { case: 'after the units changed, and the release fails too', releaseFails: true, undoFails: 'later' },
        { case: 'before the units changed, and the release fails too', releaseFails: true, undoFails: 'early' }
    ])('does not return to the build that an undo left $case, once the hold is released', async ({ releaseFails, undoFails }, context) => {
        const { host } = await createHistory(context, ['older', 'good', 'bad']);
        await host.interceptCommand('systemctl', `[[ "$*" != 'enable --now '*'rallar-api-v1-2.service'* || ! -e "${host.temporaryDir}/breaks" ]] || exit 1`);
        await writeFile(path.join(host.temporaryDir, 'breaks'), '');
        await expect(host.undo('undo', undoFails === 'early' ? { ...GOOD_RUN, check: 'refuses' } : GOOD_RUN)).rejects.toThrow();
        await host.merge('repaired', true);
        if (releaseFails) {
            await expect(host.undo('release the hold', GOOD_RUN)).rejects.toThrow();
            await host.removeTemporaryFile('breaks');
        }
        else {
            await host.removeTemporaryFile('breaks');
            await host.undo('release the hold', GOOD_RUN);
        }
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('repaired'));

        await host.undo('undo', GOOD_RUN);

        expect(await host.readStartableBuilds()).toEqual(everyApiServer('good'));
    });

    it('changes nothing when the hold cannot be written, and says so', async (context) => {
        const { host } = await createHistory(context, ['good', 'bad']);
        const before = await host.readRunningBuildDir();
        await host.interceptCommand('mv', '[[ "$*" != *API-ROLLOUTS-ARE-ON-HOLD* ]] || exit 1');

        await expect(host.undo('undo', GOOD_RUN)).rejects.toMatchObject({
            stdout: expect.stringContaining('RALLAR_RUN_SUMMARY=The hold could not be written, so nothing was changed.')
        });

        expect(await host.readRunningBuildDir()).toBe(before);
        expect(await readdir(before)).not.toContain('API-ROLLOUTS-ARE-ON-HOLD');
    });

    it('passes by a build from before the undo existed', async (context) => {
        const { host } = await createHistory(context, ['good']);
        await host.git(['-C', host.sourceDir, 'rm', '--quiet', 'scripts/hosted-rallar/controller/rallar-api-hold.sh']);
        await host.git(['-C', host.sourceDir, 'commit', '--quiet', '-m', 'without an undo']);
        await host.rollOut(GOOD_RUN);
        await host.merge('bad', true);
        await host.rollOut(GOOD_RUN);

        await host.undo('undo', GOOD_RUN);

        expect(await host.readStartableBuilds()).toEqual(everyApiServer('good'));
    });

    it('sets the hold before it changes anything, and keeps it when it fails', async (context) => {
        const { host, commits } = await createHistory(context, ['good', 'bad']);

        const failed = host.undo('undo', { ...GOOD_RUN, check: 'refuses' });

        await expect(failed).rejects.toMatchObject({ stdout: expect.stringContaining('RALLAR_RUN_SUMMARY=The undo failed') });
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('bad'));
        await host.merge('next', true);
        await expect(host.rollOut(GOOD_RUN)).rejects.toMatchObject({ stdout: expect.stringContaining(`RALLAR_API_ROLLOUTS_HELD=${commits[0]}`) });
        await host.undo('undo', GOOD_RUN);
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('good'));
    });

    it('goes back over a migration that only adds, and names it', async (context) => {
        const { host } = await createHistory(context, ['good']);
        await host.writeSource(migration, '-- More room.\nALTER TABLE "rooms" ADD COLUMN "note" TEXT;\nCREATE INDEX rooms_ix\n    ON rooms (note);\n');
        await host.merge('bad', true);
        await host.rollOut(GOOD_RUN);

        const { stdout } = await host.undo('undo', GOOD_RUN);

        expect(await host.readStartableBuilds()).toEqual(everyApiServer('good'));
        expect(stdout).toContain('RALLAR_RUN_SUMMARY=The database keeps these migrations, which that build works with: `20270101120000_more`.');
    });

    it('goes back over a migration that names a pull request only to a build that has it', async (context) => {
        const { host } = await createHistory(context, ['old', 'good (#12)']);
        await host.writeSource(migration, '-- Works with every build since #12: nothing reads it.\nALTER TABLE rooms DROP COLUMN note;\n');
        await host.merge('bad (#13)', true);
        await host.rollOut(GOOD_RUN);
        await host.undo('undo', GOOD_RUN);
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('good (#12)'));
        const refusal = {
            stdout: expect.stringMatching(/RALLAR_RUN_SUMMARY=.*`20270101120000_more` \(removes something: .*older than #12\)\. Nothing was changed/)
        };

        await expect(host.undo('undo', GOOD_RUN)).rejects.toMatchObject(refusal);

        // The database still has the migration when the repair removes its file.
        await rm(path.join(host.sourceDir, migration));
        await host.merge('repaired (#14)', true);
        await host.undo('release the hold', GOOD_RUN);
        await host.undo('undo', GOOD_RUN);
        await expect(host.undo('undo', GOOD_RUN)).rejects.toMatchObject(refusal);
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('good (#12)'));
    });

    it('refuses, and holds nothing, when nobody can judge the migrations', async (context) => {
        const { host } = await createHistory(context, ['good', 'bad']);
        await host.interceptCommand('node', 'exit 1');

        await expect(host.undo('undo', GOOD_RUN)).rejects.toMatchObject({
            stdout: expect.stringMatching(/RALLAR_RUN_SUMMARY=The server could not tell whether .* Nothing was changed, and nothing is on hold/)
        });

        expect(await host.readStartableBuilds()).toEqual(everyApiServer('bad'));
        expect(await readdir(await host.readRunningBuildDir())).not.toContain('API-ROLLOUTS-ARE-ON-HOLD');
    });

    it('refuses to go back over a migration whose file changed', async (context) => {
        const { host } = await createHistory(context, []);
        await host.writeSource(migration, 'CREATE TABLE a (b text);\n');
        await host.merge('good', true);
        await host.rollOut(GOOD_RUN);
        await host.writeSource(migration, 'CREATE TABLE a (b text, c text);\n');
        await host.merge('bad', true);
        await host.rollOut(GOOD_RUN);

        await expect(host.undo('undo', GOOD_RUN)).rejects.toMatchObject({ stdout: expect.stringContaining('its file changed after it was made') });
    });

    it.for([
        'ALTER TABLE "rooms" DROP COLUMN "note";\n',
        `ALTER TABLE a ADD COLUMN b TEXT DEFAULT '--'; DROP TABLE c;\n`,
        `CREATE TABLE a (b TEXT DEFAULT '\n--'); DROP TABLE c;\n`,
        'CREATE TABLE a (b TEXT /* -- */); DROP TABLE c;\n',
        'CREATE TABLE a (b TEXT, FOREIGN KEY(b)REFERENCES "c"(b));\n',
        'CREATE TABLE a PARTITION OF c FOR VALUES IN (1);\n',
        'CREATE TABLE a (b TEXT)INHERITS(c);\n'
    ])('refuses to go back over any other migration, and holds nothing: %s', async (sql, context) => {
        const { host } = await createHistory(context, ['good']);
        await host.writeSource(migration, sql);
        await host.merge('bad', true);
        await host.rollOut(GOOD_RUN);

        await expect(host.undo('undo', GOOD_RUN)).rejects.toMatchObject({
            stdout: expect.stringMatching(/RALLAR_RUN_SUMMARY=.*`20270101120000_more`.*Nothing was changed/)
        });

        expect(await host.readStartableBuilds()).toEqual(everyApiServer('bad'));
        await host.merge('repaired', true);
        await host.rollOut(GOOD_RUN);
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('repaired'));
    });
});

describe('the build that an undo returns to', () => {
    /** The server can fetch nothing and install nothing. */
    const undoWithoutNetwork = async (host: ControllerHost) => await host.undo('undo', { ...GOOD_RUN, install: 'fails' });
    const cutNetwork = async (host: ControllerHost) => await rename(host.sourceDir, `${host.sourceDir}-away`);

    it('is kept, and starts again without the network, and so does the one further back', async (context) => {
        const { host, commits } = await createHistory(context, ['good', 'fine', 'bad']);
        await cutNetwork(host);

        const first = await undoWithoutNetwork(host);

        expect(first.stdout).toContain('RALLAR_RUN_SUMMARY=The server still had that build, so nothing was downloaded or built.');
        expect((await host.readCommands()).filter((command) => /^npm .* (?:ci|build)$/u.test(command))).toEqual([]);
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('fine'));
        expect(path.basename(await host.readRunningBuildDir())).toContain(commits[1]);
        await undoWithoutNetwork(host);
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('good'));
    });

    it('is the only one kept beside the running and the new one', async (context) => {
        const { host, commits } = await createHistory(context, ['older', 'good', 'fine', 'bad']);
        const readKeptCommits = async () => (await readdir(host.buildsDir)).map((name) => name.slice(0, 40)).toSorted();

        expect(await readKeptCommits()).toEqual(commits.slice(1).toSorted());
        await host.undo('undo', GOOD_RUN);
        expect(await readKeptCommits()).toEqual(commits.slice(1).toSorted());
        const repaired = await host.merge('repaired', true);
        await host.undo('release the hold', GOOD_RUN);
        expect(await readKeptCommits()).toEqual([commits[1]!, commits[2]!, repaired].toSorted());
    });

    it.for([
        { damage: 'a package has lost a file', file: 'node_modules/installed', text: undefined },
        { damage: 'a file of a package was cut off', file: 'node_modules/installed', text: '' },
        { damage: 'a file of the commit is missing', file: 'apps/api-v1/src/main.ts', text: undefined },
        { damage: 'git does not know the folder any more', file: '.git', text: undefined },
        { damage: 'the folder is gone', file: '.', text: undefined }
    ])('is built again when $damage, and the page says so', async ({ file, text }, context) => {
        const { host, commits } = await createHistory(context, ['good', 'bad']);
        const kept = (await readdir(host.buildsDir)).find((name) => name.startsWith(commits[0]!))!;
        const damaged = path.join(host.buildsDir, kept, file);
        await (text === undefined ? rm(damaged, { recursive: true }) : writeFile(damaged, text));

        const { stdout } = await host.undo('undo', GOOD_RUN);

        expect(stdout).toContain('RALLAR_RUN_SUMMARY=The server did not have that build any more, or not whole, so it was downloaded and built again.');
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('good'));
        expect(path.basename(await host.readRunningBuildDir())).not.toBe(kept);
    });

    it('is never one of a rollout that did not complete', async (context) => {
        const { host, commits } = await createHistory(context, ['good']);
        const completed = await host.readRunningBuildDir();
        await expect(host.rollOut({ ...GOOD_RUN, install: 'is-killed' })).rejects.toThrow();
        expect((await readdir(host.buildsDir)).filter((name) => name.startsWith(commits[0]!))).toHaveLength(2);
        await host.merge('bad', true);
        await host.rollOut(GOOD_RUN);

        await undoWithoutNetwork(host);

        expect(await host.readRunningBuildDir()).toBe(completed);
    });

    it('keeps the settings that its pages were built with', async (context) => {
        const host = await createControllerHost(context, 'api');
        const readPageSettings = async () => await readFile(path.join(path.dirname(host.apiEnvironmentFile), 'spa.env'), 'utf8');
        await host.merge('good', true);
        await host.rollOut({ ...GOOD_RUN, environment: { RALLAR_BLACK_BOX_ROOM_ID: 'another-room' } });
        await host.merge('bad', true);
        await host.rollOut(GOOD_RUN);
        expect(await readPageSettings()).not.toContain('another-room');

        await host.undo('undo', GOOD_RUN);

        expect(await readPageSettings()).toContain('VITE_RALLAR_ROOM_ID=another-room\n');
    });
});

describe('the hold of the API rollouts', () => {
    it('refuses every other commit before anything changes, and says so', async (context) => {
        const { host, commits } = await createHistory(context, ['good', 'bad']);
        await host.undo('undo', GOOD_RUN);
        const held = await host.readRunningBuildDir();
        const next = await host.merge('next', true);

        for (const ref of ['main', next, commits[1]!]) {
            await expect(host.rollOut({ ...GOOD_RUN, environment: { RALLAR_REPO_REF: ref } })).rejects.toMatchObject({
                stdout: expect.stringMatching(/^RALLAR_RUN_SUMMARY=API rollouts are on hold, so nothing was rolled out\..*release the hold/m)
            });
            expect((await host.readCommands()).filter((command) => /^(?:systemctl|npm|chown|rsync) /u.test(command))).toEqual([]);
        }
        expect(await host.readRunningBuildDir()).toBe(held);
    });

    it('stays when a second undo refuses, and the page says what ends it', async (context) => {
        const { host } = await createHistory(context, ['older']);
        await host.writeSource(migration, 'DROP TABLE c;\n');
        await host.merge('good', true);
        await host.rollOut(GOOD_RUN);
        await host.merge('bad', true);
        await host.rollOut(GOOD_RUN);
        await host.undo('undo', GOOD_RUN);

        await expect(host.undo('undo', GOOD_RUN)).rejects.toMatchObject({
            stdout: expect.stringMatching(/Nothing was changed, and the earlier hold stays\. Repair `main`, then start this workflow with `release the hold`\./)
        });
        await expect(host.rollOut({ ...GOOD_RUN, environment: { RALLAR_REPO_REF: 'main' } })).rejects.toMatchObject({
            stdout: expect.stringContaining('RALLAR_API_ROLLOUTS_HELD=')
        });
    });

    it('lets the held commit roll out again, and stays', async (context) => {
        const { host, commits } = await createHistory(context, ['good', 'bad']);
        await host.undo('undo', GOOD_RUN);
        const before = await host.readRunningBuildDir();

        await host.rollOut({ ...GOOD_RUN, environment: { RALLAR_REPO_REF: commits[0]! } });

        expect(await host.readRunningBuildDir()).not.toBe(before);
        await expect(host.rollOut(GOOD_RUN)).rejects.toMatchObject({ stdout: expect.stringContaining('RALLAR_API_ROLLOUTS_HELD=') });
    });

    it('is a change that a rollout script from before the hold refuses too', async (context) => {
        const { host } = await createHistory(context, ['good', 'bad']);
        const readChanges = async () => await host.git(['-C', await host.readRunningBuildDir(), 'status', '--porcelain']);

        expect(await readChanges()).toBe('');
        await expect(host.undo('undo', { ...GOOD_RUN, check: 'refuses' })).rejects.toThrow();
        expect(await readChanges()).toBe('?? API-ROLLOUTS-ARE-ON-HOLD');
        await host.undo('undo', GOOD_RUN);
        expect(await readChanges()).toBe('?? API-ROLLOUTS-ARE-ON-HOLD');
    });

    it('still refuses a build whose files somebody changed', async (context) => {
        const { host, commits } = await createHistory(context, ['good', 'bad']);
        await host.undo('undo', GOOD_RUN);
        await writeFile(path.join(await host.readRunningBuildDir(), 'build-name'), 'changed\n');

        await expect(host.rollOut({ ...GOOD_RUN, environment: { RALLAR_REPO_REF: commits[0]! } }))
            .rejects.toMatchObject({ stderr: expect.stringContaining('local changes') });
    });

    it('ends with the newest commit of main running, and the undo after it returns to the build that was held', async (context) => {
        const { host } = await createHistory(context, ['good', 'bad']);
        await host.undo('undo', GOOD_RUN);
        await host.merge('between', true);
        await host.merge('repaired', true);

        await host.undo('release the hold', GOOD_RUN);

        expect(await host.readStartableBuilds()).toEqual(everyApiServer('repaired'));
        await host.merge('next', true);
        await host.rollOut(GOOD_RUN);
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('next'));
        await host.undo('undo', GOOD_RUN);
        await host.undo('undo', GOOD_RUN);
        expect(await host.readStartableBuilds()).toEqual(everyApiServer('good'));
    });

    it('stays when the newest commit of main cannot be fetched', async (context) => {
        const { host } = await createHistory(context, ['good', 'bad']);
        await host.undo('undo', GOOD_RUN);
        const held = await host.readRunningBuildDir();
        await rename(host.sourceDir, `${host.sourceDir}-away`);

        await expect(host.undo('release the hold', GOOD_RUN)).rejects.toMatchObject({
            stdout: expect.stringContaining('RALLAR_RUN_SUMMARY=The newest commit of `main` could not be fetched. Nothing was changed, and the hold stays.')
        });

        expect(await host.readRunningBuildDir()).toBe(held);
        expect(existsSync(path.join(held, 'API-ROLLOUTS-ARE-ON-HOLD'))).toBe(true);
    });

    it('changes nothing when there is no hold to release', async (context) => {
        const { host } = await createHistory(context, ['good']);
        const before = await host.readRunningBuildDir();

        const { stdout } = await host.undo('release the hold', GOOD_RUN);

        expect(stdout).toContain('RALLAR_RUN_SUMMARY=There is no hold. Nothing was changed.');
        expect(await host.readRunningBuildDir()).toBe(before);
    });

    it('does not reach the games server', async (context) => {
        const host = await createControllerHost(context, 'games');

        await expect(host.undo('undo', GOOD_RUN)).rejects.toMatchObject({ stderr: expect.stringContaining('api') });
        await host.rollOut(GOOD_RUN);
        expect(existsSync(path.join(host.lockDir, 'completed-api-rollouts'))).toBe(false);
    });

    it('notes at most the last twenty rollouts', async (context) => {
        const { host, commits } = await createHistory(context, ['good']);
        const notes = path.join(host.lockDir, 'completed-api-rollouts');
        await writeFile(notes, Array.from({ length: 25 }, (_, index) => `${String(index).padStart(40, '0')}\n`).join(''));

        await host.rollOut(GOOD_RUN);

        const noted = (await readFile(notes, 'utf8')).trim().split('\n');
        expect(noted).toHaveLength(20);
        expect(noted.at(-1)).toContain(commits[0]);
    });
});
