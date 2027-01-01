import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { TestContext } from 'vitest';

import { createControllerHost, GOOD_RUN, type ControllerHost } from './create-controller-host.ts';

// Each test runs the whole rollout script one to three times, with real git and openssl, at 1.0 to 1.5 s a run.
vi.setConfig({ testTimeout: 20_000 });

const arEyeService = 'rallar-ar-eye-hunter-server-v1.service';
const relicService = 'rallar-relic-hunter-server-v1.service';
const controlService = 'rallar-black-box-control.service';
const everyGameServer = (build: string) => ({ [arEyeService]: build, [relicService]: build });

/** A games host that went through one rollout for each name, so its servers run the last one from a folder of its own. */
async function createHostRunning(context: TestContext, names: readonly string[]): Promise<ControllerHost> {
    const host = await createControllerHost(context, 'games');
    for (const name of names) {
        await host.merge(name, true);
        await host.rollOut(GOOD_RUN);
    }
    return host;
}

/** Lists a process whose folder nobody can read. */
async function addProcessWithoutFolder(host: ControllerHost, state: string): Promise<string> {
    const entry = path.join(host.processDir, '600');
    await mkdir(entry);
    await writeFile(path.join(entry, 'cwd'), '');
    await writeFile(path.join(entry, 'status'), `Name:\tbun\nState:\t${state}\n`);
    return entry;
}

/** What a rollout with the scripts of a commit from before this layout leaves: the clone moved, and units that name it. */
async function goBackToTheClone(host: ControllerHost, commit: string, build: string): Promise<void> {
    await host.git(['-C', host.cloneDir, 'checkout', '--quiet', '--detach', commit]);
    await mkdir(path.join(host.cloneDir, 'node_modules'), { recursive: true });
    await writeFile(path.join(host.cloneDir, 'node_modules/installed'), `${build}\n`);
    for (const service of Object.keys(everyGameServer(build))) {
        const unit = path.join(host.unitDir, service);
        await writeFile(unit, (await readFile(unit, 'utf8')).replace(/^(WorkingDirectory=).*(\/apps\/.*)$/m, `$1${host.cloneDir}$2`));
    }
}

describe('the folder of each build', () => {
    it.for([
        { case: 'its packages are installed, on a host with only the clone', names: [] },
        { case: 'its packages are installed, on a host with build folders', names: ['second'] }
    ])('leaves the running build startable while $case', async ({ names }, context) => {
        const host = await createHostRunning(context, names);
        const running = names.at(-1) ?? 'first';
        const commit = await host.merge('next', true);

        await host.rollOut({ ...GOOD_RUN, environment: { RALLAR_REPO_REF: commit.toUpperCase() } });

        expect(await host.readStartableBuildsDuringInstall()).toEqual(everyGameServer(running));
        expect(await host.readStartableBuilds()).toEqual(everyGameServer('next'));
        const buildDir = await host.readRunningBuildDir();
        expect(path.dirname(buildDir)).toBe(host.buildsDir);
        expect(path.basename(buildDir)).toMatch(new RegExp(`^${commit}-\\w{6}$`));
        expect((await stat(buildDir)).mode & 0o777).toBe(0o755);
        const unit = await readFile(path.join(host.unitDir, relicService), 'utf8');
        expect(unit).toContain(`Environment=RALLAR_BUILD_ID=${commit}\n`);
        expect((await host.readCommands()).filter((command) => command.startsWith('chown '))).toEqual([`chown -R rallar:rallar ${buildDir}`]);
    });

    it.for(
        [
            { failure: 'refuses its configuration', run: { ...GOOD_RUN, check: 'refuses' } },
            { failure: 'fails in npm ci', run: { ...GOOD_RUN, install: 'fails' } },
            { failure: 'is killed in npm ci', run: { ...GOOD_RUN, install: 'is-killed' } }
        ] as const
    )('leaves the running build startable when the new one $failure, and the next rollout cleans up', async ({ run }, context) => {
        const host = await createHostRunning(context, []);
        await host.merge('broken', true);

        await expect(host.rollOut(run)).rejects.toThrow();

        expect(await host.readStartableBuilds()).toEqual(everyGameServer('first'));
        expect((await host.readCommands()).filter((command) => command.startsWith('systemctl stop'))).toEqual([]);
        const [left] = await readdir(host.buildsDir);
        await host.merge('fixed', true);
        await host.rollOut(GOOD_RUN);
        expect(await host.readStartableBuilds()).toEqual(everyGameServer('fixed'));
        expect(existsSync(path.join(host.buildsDir, left!))).toBe(false);
    });

    it('prepares the commit that runs already in another folder', async (context) => {
        const host = await createHostRunning(context, ['second']);
        const before = await host.readRunningBuildDir();

        await host.rollOut(GOOD_RUN);

        expect(await host.readStartableBuildsDuringInstall()).toEqual(everyGameServer('second'));
        expect(await host.readRunningBuildDir()).not.toBe(before);
    });

    it('stops the servers before it writes the units that name the new build', async (context) => {
        const host = await createHostRunning(context, []);
        await host.merge('second', true);
        await host.interceptCommand('systemctl', `[[ "$1" != stop ]] || cat "${host.unitDir}/$2" >>"${host.temporaryDir}/units-at-stop"`);

        await host.rollOut(GOOD_RUN);

        const atStop = await readFile(path.join(host.temporaryDir, 'units-at-stop'), 'utf8');
        expect(atStop.match(/^WorkingDirectory=.*$/gm)).toEqual([
            `WorkingDirectory=${host.cloneDir}/apps/relic-hunter-server-v1`,
            `WorkingDirectory=${host.cloneDir}/apps/ar-eye-hunter-server-v1`
        ]);
    });

    it('migrates each store with the migrations of the new build', async (context) => {
        const host = await createHostRunning(context, ['second']);

        const build = await host.readRunningBuildDir();
        expect((await host.readMigrations()).map((migration) => migration.directory)).toEqual([`${build}/apps/api-v1`, `${build}/apps/api-v1`]);
    });

    it('publishes the pages of the new build, and states that build as the one that is ready', async (context) => {
        const host = await createControllerHost(context, 'api');
        const second = await host.merge('second', true);

        await host.rollOut(GOOD_RUN);

        const build = await host.readRunningBuildDir();
        const published = (await host.readCommands()).filter((command) => command.startsWith('rsync '));
        expect(published).toEqual([
            `rsync -a --delete ${build}/apps/rallar-black-box/dist/ /var/www/rallar-black-box/`,
            `rsync -a --delete ${build}/apps/rallar-black-box-headless/dist/ /var/www/rallar-black-box/headless/`
        ]);
        const readiness = JSON.parse(await readFile(path.join(host.unitDir, '../readiness.json'), 'utf8')) as { readonly deployedCommit: string; };
        expect(readiness.deployedCommit).toBe(second);
    });

    it('reads which build runs from the drop-in file that changes it', async (context) => {
        const host = await createHostRunning(context, ['second']);
        const second = await host.readRunningBuildDir();
        await host.rollOut(GOOD_RUN);
        await writeFile(path.join(second, 'apps/api-v1/src/main.ts'), 'a repair by hand\n');
        await mkdir(path.join(host.unitDir, `${relicService}.d`));
        await writeFile(
            path.join(host.unitDir, `${relicService}.d/folder.conf`),
            `[Service]\nWorkingDirectory=-${second}/apps/relic-hunter-server-v1\n`
        );

        await expect(host.rollOut(GOOD_RUN)).rejects.toThrow('has local changes; refusing controlled rollout');
    });

    it('refuses to replace a build that was changed on the host', async (context) => {
        const host = await createHostRunning(context, ['second']);
        await writeFile(path.join(await host.readRunningBuildDir(), 'apps/api-v1/src/main.ts'), 'a repair by hand\n');
        await host.merge('third', true);

        await expect(host.rollOut(GOOD_RUN)).rejects.toThrow('has local changes; refusing controlled rollout');
        expect(await readdir(host.buildsDir)).toHaveLength(1);
    });

    it('goes back to the clone and forward again', async (context) => {
        const host = await createHostRunning(context, ['second']);
        const second = await host.readRunningBuildDir();
        const first = await host.git(['-C', host.cloneDir, 'rev-parse', 'HEAD']);
        // An older rollout refuses a checkout with changes, so the clone must stay as it was cloned.
        expect(await host.git(['-C', host.cloneDir, 'status', '--porcelain'])).toBe('');
        await goBackToTheClone(host, first, 'first');
        await host.merge('third', true);

        await host.rollOut(GOOD_RUN);

        expect(await host.readStartableBuildsDuringInstall()).toEqual(everyGameServer('first'));
        expect(await host.readStartableBuilds()).toEqual(everyGameServer('third'));
        expect(existsSync(second)).toBe(false);
        expect(existsSync(path.join(host.cloneDir, 'node_modules'))).toBe(true);
        await host.rollOut(GOOD_RUN);
        expect(existsSync(path.join(host.cloneDir, 'node_modules'))).toBe(false);
        expect(await host.git(['-C', host.cloneDir, 'status', '--porcelain'])).toBe('');
    });
});

describe('the build folders of the control server', () => {
    it('keep the build of the clone startable until the new one starts, and hold the build it replaced', async (context) => {
        const host = await createControllerHost(context, 'control');
        await host.merge('second', true);

        await host.rollOut(GOOD_RUN);

        expect(await host.readStartableBuildsDuringInstall()).toEqual({ [controlService]: 'first' });
        expect(await host.readStartableBuilds()).toEqual({ [controlService]: 'second' });
        const second = await host.readRunningBuildDir();
        expect(path.dirname(second)).toBe(host.buildsDir);
        const third = await host.merge('third', true);
        await host.rollOut(GOOD_RUN);
        expect(await host.readStartableBuildsDuringInstall()).toEqual({ [controlService]: 'second' });
        expect(existsSync(second)).toBe(true);
        expect(await readFile(path.join(host.unitDir, controlService), 'utf8')).toContain(`Environment=RALLAR_BUILD_ID=${third}\n`);
        await host.rollOut(GOOD_RUN);
        expect(existsSync(second)).toBe(false);
    });

    it.for(
        [
            { failure: 'fails in npm ci', run: { ...GOOD_RUN, install: 'fails' } },
            { failure: 'refuses its configuration', run: { ...GOOD_RUN, check: 'refuses' } }
        ] as const
    )('leave the running build startable when the new one $failure', async ({ run }, context) => {
        const host = await createControllerHost(context, 'control');
        await host.merge('broken', true);

        await expect(host.rollOut(run)).rejects.toThrow();

        expect(await host.readStartableBuilds()).toEqual({ [controlService]: 'first' });
        expect((await host.readCommands()).filter((command) => /^systemctl (stop|start|daemon-reload)/.test(command))).toEqual([]);
    });

    // The headless workers' own workflow starts them, and a rollout of the control server does not restart them.
    it('keep the packages the headless workers of that host run from', async (context) => {
        const host = await createControllerHost(context, 'control');
        await host.merge('second', true);
        await host.rollOut(GOOD_RUN);
        const second = await host.readRunningBuildDir();
        await host.startWorkers();

        await host.rollOut(GOOD_RUN);
        await host.rollOut(GOOD_RUN);

        expect(existsSync(path.join(second, 'node_modules/installed'))).toBe(true);
    });
});

describe('a rollout that ends after the stop', () => {
    it('starts no game before its own store is migrated, and keeps the second on the old build until then', async (context) => {
        const host = await createHostRunning(context, []);
        await host.merge('second', true);

        await host.rollOut(GOOD_RUN);

        expect((await host.readMigrations()).map((migration) => migration.startable)).toEqual([
            { [relicService]: 'stays stopped', [arEyeService]: 'first' },
            { [relicService]: 'second', [arEyeService]: 'stays stopped' }
        ]);
        expect(await host.readStartableBuilds()).toEqual(everyGameServer('second'));
        const commands = (await host.readCommands()).filter((command) => /daemon-reload|migrate deploy|enable --now rallar/.test(command));
        expect(commands.map((command) => command.split(' ').slice(0, 2).join(' '))).toEqual([
            'systemctl daemon-reload',
            'runuser -u',
            'systemctl daemon-reload',
            'runuser -u',
            'systemctl enable',
            'systemctl enable'
        ]);
    });

    it.for([
        { migration: 1, startable: { [relicService]: 'stays stopped', [arEyeService]: 'first' }, started: arEyeService },
        { migration: 2, startable: { [relicService]: 'second', [arEyeService]: 'stays stopped' }, started: relicService }
    ])('starts only the other game when migration $migration fails', async ({ migration, startable, started }, context) => {
        const host = await createHostRunning(context, []);
        await host.merge('second', true);
        const counter = path.join(host.temporaryDir, 'counted');
        await host.interceptCommand(
            'runuser',
            `if [[ "$*" == *'prisma migrate deploy' ]]; then echo >>"${counter}"; [[ "$(wc -l <"${counter}")" != ${migration} ]] || exit 37; fi`
        );

        await expect(host.rollOut(GOOD_RUN)).rejects.toThrow();

        expect(await host.readStartableBuilds()).toEqual(startable);
        expect((await host.readCommands()).filter((command) => command.startsWith('systemctl start rallar'))).toEqual([`systemctl start ${started}`]);
        await rm(path.join(host.unitDir, '../bin/runuser'));
        await symlink('record-command', path.join(host.unitDir, '../bin/runuser'));
        await host.rollOut(GOOD_RUN);
        expect(await host.readStartableBuilds()).toEqual(everyGameServer('second'));
    });

    it('starts no API server before the store is migrated', async (context) => {
        const host = await createControllerHost(context, 'api');
        await host.merge('second', true);

        await host.rollOut(GOOD_RUN);

        const [migration] = await host.readMigrations();
        expect(new Set(Object.values(migration!.startable))).toEqual(new Set(['stays stopped']));
        expect(new Set(Object.values(await host.readStartableBuilds()))).toEqual(new Set(['second']));
    });

    // A rollout can be killed, or the host can reboot, between any two of these commands.
    it.for(['games', 'api'] as const)('never leaves a unit of the %s host that would start on a store before its migration', async (role, context) => {
        const host = await createControllerHost(context, role);
        await host.merge('second', true);
        const moments = path.join(host.temporaryDir, 'moments');
        const record = `{ echo "before $*"; bash "${host.unitDir}/../read-startable-builds"; } >>"${moments}"`;
        await host.interceptCommand('mv', record);
        await host.interceptCommand('systemctl', record);
        await host.interceptCommand(
            'runuser',
            `[[ "$*" != *'prisma migrate deploy' ]] || echo "migrates $(wc -l <"${host.unitDir}/../migrations")" >>"${moments}"`
        );

        await host.rollOut(GOOD_RUN);

        const [beforeAll, beforeSecond] = (await readFile(moments, 'utf8')).split(/^migrates .*$/m);
        expect(beforeAll).toContain('before daemon-reload');
        expect(beforeAll).not.toContain('=second');
        expect(beforeSecond).toContain(role === 'games' ? `${relicService}=second` : '=second');
        if (role === 'games') {
            expect(beforeSecond).not.toContain(`${arEyeService}=second`);
        }
    });

    it('lets only root read the API environment, which holds the secrets', async (context) => {
        const host = await createControllerHost(context, 'api');

        await host.rollOut(GOOD_RUN);

        expect((await stat(host.apiEnvironmentFile)).mode & 0o777).toBe(0o600);
    });

    it.for(
        [
            { role: 'api', file: 'apiEnvironmentFile', builds: ['first', 'first', 'first'] },
            { role: 'games', file: 'relicEnvironmentFile', builds: ['first', 'first'] },
            { role: 'games', file: 'arEyeEnvironmentFile', builds: ['first', 'second'] }
        ] as const
    )('goes on with the old build and environment when the checked $file cannot be written', async ({ role, file, builds }, context) => {
        const host = await createControllerHost(context, role);
        await host.merge('second', true);
        const before = await readFile(host[file], 'utf8');
        await host.interceptCommand(
            'install',
            `if [[ "\${*: -1}" == "${host[file]}"* ]]; then head -c 20 "\${*: -2:1}" >"\${*: -1}"; echo 'No space left on device' >&2; exit 1; fi`
        );

        await expect(host.rollOut(GOOD_RUN)).rejects.toThrow('No space left on device');

        expect(await readFile(host[file], 'utf8')).toBe(before);
        expect(Object.values(await host.readStartableBuilds())).toEqual(builds);
        expect((await host.readCommands()).filter((command) => command.startsWith('systemctl start rallar'))).toHaveLength(builds.length);
    });
});

describe('a unit that cannot be written', () => {
    /** Ends every write to a unit file whose path matches with half of the file, as a full disk does. */
    const fillDisk = async (host: ControllerHost, unitPath: string) =>
        await host.interceptCommand(
            'cat',
            `target="$(readlink "/proc/$$/fd/1")"
if [[ $# == 0 && "\${target}" == ${unitPath}* && ! -e "${host.temporaryDir}/space" ]]; then
	head -c 40
	echo 'cat: write error: No space left on device' >&2
	exit 1
fi`
        );

    it.for(
        [
            { role: 'games', service: relicService },
            { role: 'games', service: arEyeService },
            { role: 'api', service: 'rallar-api-v1-2.service' },
            { role: 'control', service: controlService }
        ] as const
    )('leaves $service and the others whole, and the next rollout goes on from there', async ({ role, service }, context) => {
        const host = await createControllerHost(context, role);
        await host.merge('second', true);
        await fillDisk(host, `"${host.unitDir}"/*"${service}"`);

        await expect(host.rollOut(GOOD_RUN)).rejects.toThrow('No space left on device');

        expect(new Set(Object.values(await host.readStartableBuilds()))).toEqual(new Set(['first']));
        await writeFile(path.join(host.temporaryDir, 'space'), '');
        await host.rollOut(GOOD_RUN);
        expect(new Set(Object.values(await host.readStartableBuilds()))).toEqual(new Set(['second']));
        expect((await readdir(host.unitDir)).filter((name) => !/^rallar-[\w-]+\.service$/.test(name))).toEqual([]);
    });

    it('leaves the environment of the old build with its unit', async (context) => {
        const host = await createHostRunning(context, []);
        const before = await readFile(host.relicEnvironmentFile, 'utf8');
        await fillDisk(host, `"${host.unitDir}"/*"${relicService}"`);

        await expect(host.rollOut(GOOD_RUN)).rejects.toThrow('No space left on device');

        expect(await readFile(host.relicEnvironmentFile, 'utf8')).toBe(before);
    });

    it.for([relicService, arEyeService])('ends the rollout before the stop when the check cannot write %s', async (service, context) => {
        const host = await createHostRunning(context, []);
        await host.merge('second', true);
        await fillDisk(host, `"${host.temporaryDir}"/*"${service}"`);

        await expect(host.rollOut(GOOD_RUN)).rejects.toThrow('No space left on device');

        expect((await host.readCommands()).filter((command) => /^systemctl (stop|start)|^systemd-run/.test(command))).toEqual([]);
    });

    it('leaves the unit of the headless workers whole', async (context) => {
        const host = await createHostRunning(context, []);
        await host.startWorkers();
        const unit = path.join(host.unitDir, 'rallar-black-box-headless-worker.service');
        const before = await readFile(unit, 'utf8');
        await fillDisk(host, `"${unit}"`);

        await expect(host.startWorkers()).rejects.toThrow('No space left on device');

        expect(await readFile(unit, 'utf8')).toBe(before);
        expect(await host.readCommands()).not.toContain('systemctl restart rallar-black-box-headless-worker.service');
    });
});

describe('the headless workers of a host', () => {
    it('keep the environment they have when the control server gives no run token', async (context) => {
        const host = await createHostRunning(context, []);
        await host.startWorkers();
        const environment = await host.readWorkerEnvironment();
        await host.refuseRunTokens();

        await expect(host.startWorkers()).rejects.toThrow('issued no run token for controller-01');

        expect(environment['workers.env']).toContain('RALLAR_BLACK_BOX_AGENT_1_CONTROL_TOKEN=');
        expect(await host.readWorkerEnvironment()).toEqual(environment);
    });

    // The api role is the scripts' default, so a call without a role on the control server's host is a likely slip.
    it('are refused under a role the host does not have, with the role to set', async (context) => {
        const host = await createControllerHost(context, 'control');

        await expect(host.startWorkers('api')).rejects.toThrow(
            /rallar-api-v1\.service names no build of the role api\. Set RALLAR_CONTROLLER_ROLE to this host's role/
        );

        expect((await host.readCommands()).filter((command) => /^(npm|systemctl) /.test(command))).toEqual([]);
        expect(await readdir(host.unitDir)).toEqual([controlService]);
    });

    it('run from the build of its servers, which keeps its packages, and hold that build', async (context) => {
        const host = await createHostRunning(context, ['second']);
        const second = await host.readRunningBuildDir();

        await host.startWorkers();

        const unit = await readFile(path.join(host.unitDir, 'rallar-black-box-headless-worker.service'), 'utf8');
        expect(unit).toContain(`WorkingDirectory=${second}\n`);
        expect((await host.readCommands()).filter((command) => command.startsWith('npm '))).toEqual([]);
        await host.merge('third', true);
        await host.rollOut(GOOD_RUN);
        await host.rollOut(GOOD_RUN);
        expect(existsSync(path.join(second, 'node_modules/installed'))).toBe(true);
    });
});

describe('the removal of older builds', () => {
    // The unit starts from the clone, so it would hold the clone's packages for ever.
    it('takes the clone\'s packages from an API host that still had the old control server unit', async (context) => {
        const host = await createControllerHost(context, 'api');
        const leftover = path.join(host.unitDir, controlService);
        await writeFile(leftover, `[Service]\nWorkingDirectory=${host.cloneDir}/apps/rallar-black-box-control-server\n`);

        await expect(host.rollOut({ ...GOOD_RUN, check: 'refuses' })).rejects.toThrow();
        expect(existsSync(leftover)).toBe(true);
        await host.rollOut(GOOD_RUN);
        expect(existsSync(leftover)).toBe(false);
        await host.rollOut(GOOD_RUN);

        expect(existsSync(path.join(host.cloneDir, 'node_modules'))).toBe(false);
    });

    it('keeps the build it replaces until the next rollout, and then removes it', async (context) => {
        const host = await createHostRunning(context, ['second']);
        const second = await host.readRunningBuildDir();
        await host.merge('third', true);
        await host.rollOut(GOOD_RUN);
        const third = await host.readRunningBuildDir();
        expect(await readdir(host.buildsDir)).toHaveLength(2);

        // A rollout killed while git adds a folder leaves it locked.
        await host.git(['-C', host.cloneDir, 'worktree', 'lock', '--reason', 'initializing', second]);
        await host.merge('fourth', true);
        await expect(host.rollOut({ ...GOOD_RUN, install: 'fails' })).rejects.toThrow();

        expect(existsSync(second)).toBe(false);
        expect(existsSync(third)).toBe(true);
        expect(await host.readStartableBuilds()).toEqual(everyGameServer('third'));
    });

    it.for([
        {
            user: 'the unit of another service names',
            use: async (host: ControllerHost, folder: string) => {
                await writeFile(path.join(host.unitDir, 'other.service'), `[Service]\nWorkingDirectory=${folder}\n`);
            }
        },
        {
            user: 'a drop-in file of a unit names',
            use: async (host: ControllerHost, folder: string) => {
                await mkdir(path.join(host.unitDir, `${arEyeService}.d`));
                await writeFile(path.join(host.unitDir, `${arEyeService}.d/folder.conf`), `[Service]\nWorkingDirectory=-${folder}/apps\n`);
            }
        },
        {
            user: 'a unit names through a link',
            use: async (host: ControllerHost, folder: string) => {
                await symlink(host.buildsDir, path.join(host.unitDir, '../link-to-builds'));
                const linked = path.join(host.unitDir, '../link-to-builds', path.basename(folder));
                await writeFile(path.join(host.unitDir, 'other.service'), `[Service]\nWorkingDirectory=${linked}/apps/api-v1\n`);
            }
        }
    ])('keeps a build that $user', async ({ use }, context) => {
        const host = await createHostRunning(context, ['second']);
        const second = await host.readRunningBuildDir();
        await host.merge('third', true);
        await host.rollOut(GOOD_RUN);
        await use(host, second);

        await host.rollOut(GOOD_RUN);

        expect(existsSync(path.join(second, 'node_modules/installed'))).toBe(true);
    });

    // An older rollout writes the units before the stop, so a unit can name another build than the one that runs.
    it('keeps a build that a process runs in and no unit names', async (context) => {
        const host = await createHostRunning(context, ['second']);
        const second = await host.readRunningBuildDir();
        const server = spawn('sleep', ['600'], { cwd: path.join(second, 'apps/relic-hunter-server-v1'), stdio: 'ignore' });
        context.onTestFinished(() => void server.kill('SIGKILL'));
        await symlink(`/proc/${server.pid}`, path.join(host.processDir, '700'));
        await goBackToTheClone(host, 'HEAD', 'first');

        await host.rollOut(GOOD_RUN);

        expect(existsSync(path.join(second, 'node_modules/installed'))).toBe(true);
    });

    it.for([
        { process: 'ends during the scan', ends: true },
        { process: 'has ended and waits for its parent', ends: false }
    ])('looks past a process that $process', async ({ ends }, context) => {
        const host = await createHostRunning(context, ['second']);
        const second = await host.readRunningBuildDir();
        await host.rollOut(GOOD_RUN);
        const third = await host.readRunningBuildDir();
        await host.addProcess(700, path.join(second, 'apps/relic-hunter-server-v1'));
        await host.rollOut(GOOD_RUN);
        const ended = await addProcessWithoutFolder(host, 'Z (zombie)');
        // The one that ends is there again for the scan of the next folder. The readlink of Ubuntu 26.04 stops at the
        // first path it cannot read.
        await host.interceptCommand(
            'readlink',
            `${ends ? `[[ "$*" == *"${ended}/cwd" ]] && /usr/bin/rm -rf -- "${ended}" || mkdir -p "${ended}"` : ''}
[[ "$1" != -- ]] || shift
for path; do /usr/bin/readlink -- "\${path}" || exit 1; done
exit 0`
        );

        const { stderr } = await host.rollOut(GOOD_RUN);

        expect(existsSync(path.join(second, 'node_modules/installed'))).toBe(true);
        expect(existsSync(third)).toBe(false);
        expect(stderr).not.toContain('does not show the folder');
    });

    it.for([
        {
            why: 'a process does not show its folder',
            hide: async (host: ControllerHost) => await addProcessWithoutFolder(host, 'S (sleeping)'),
            says: 'Process 600 does not show the folder it works in.'
        },
        {
            why: 'there is no list of processes',
            hide: async (host: ControllerHost) => await rm(host.processDir, { recursive: true }),
            says: 'No process shows the folder it works in.'
        }
    ])('removes nothing when $why', async ({ hide, says }, context) => {
        const host = await createHostRunning(context, ['second']);
        const second = await host.readRunningBuildDir();
        await host.rollOut(GOOD_RUN);
        await hide(host);

        const { stderr } = await host.rollOut(GOOD_RUN);

        expect(existsSync(path.join(second, 'node_modules/installed'))).toBe(true);
        expect(stderr).toContain(`::warning::${says}`);
    });

    it('removes only folders that a rollout made', async (context) => {
        const host = await createHostRunning(context, ['second']);
        const outside = path.join(host.temporaryDir, 'worktree-elsewhere');
        await host.git(['-C', host.cloneDir, 'worktree', 'add', '--quiet', '--detach', outside]);
        const linked = path.join(host.buildsDir, `${'a'.repeat(40)}-linked`);
        await symlink(outside, linked);
        await symlink(host.cloneDir, path.join(await host.readRunningBuildDir(), 'node_modules/linked-package'));
        await host.rollOut(GOOD_RUN);
        const ownWorktree = path.join(host.buildsDir, 'somebodys-worktree');
        await host.git(['-C', host.cloneDir, 'worktree', 'add', '--quiet', '--detach', ownWorktree]);
        await mkdir(path.join(host.buildsDir, 'notes'));
        await writeFile(path.join(host.buildsDir, 'notes/kept.txt'), 'by hand\n');
        const copied = path.join(host.buildsDir, `${'b'.repeat(40)}-copied`);
        await mkdir(copied);
        await writeFile(path.join(copied, 'kept.txt'), 'by hand\n');

        await host.rollOut(GOOD_RUN);

        expect(existsSync(path.join(outside, 'build-name'))).toBe(true);
        expect(existsSync(path.join(linked, 'build-name'))).toBe(true);
        expect(existsSync(path.join(ownWorktree, 'build-name'))).toBe(true);
        expect(existsSync(path.join(host.buildsDir, 'notes/kept.txt'))).toBe(true);
        expect(existsSync(path.join(copied, 'kept.txt'))).toBe(true);
        expect(existsSync(path.join(host.cloneDir, 'build-name'))).toBe(true);
    });

    it('removes nothing when it cannot read the units', async (context) => {
        const host = await createHostRunning(context, ['second', 'third']);
        const builds = await readdir(host.buildsDir);
        const cleanUp = { RALLAR_ROLLOUT_SCRIPT_SELF_TEST: 'cleanup-disk-pressure' };

        await host.rollOut({ ...GOOD_RUN, environment: { ...cleanUp, RALLAR_SYSTEMD_UNIT_DIR: `${host.unitDir}-missing` } });
        expect(await readdir(host.buildsDir)).toEqual(builds);

        await host.rollOut({ ...GOOD_RUN, environment: cleanUp });
        expect(await readdir(host.buildsDir)).toHaveLength(1);
    });

    /** What a removal leaves that was killed: `.git` is among the first files to go. */
    const killRemoval = async (folder: string) => {
        await rm(path.join(folder, '.git'));
        await rm(path.join(folder, 'apps'), { recursive: true });
    };

    it('ends a removal that was killed', async (context) => {
        const host = await createHostRunning(context, ['second']);
        const second = await host.readRunningBuildDir();
        await host.rollOut(GOOD_RUN);
        await killRemoval(second);
        // A rollout can be killed between the new folder and its files, too.
        const empty = path.join(host.buildsDir, `${'c'.repeat(40)}-abcdef`);
        await mkdir(empty);

        await host.rollOut(GOOD_RUN);

        expect(existsSync(second)).toBe(false);
        expect(existsSync(empty)).toBe(false);
        expect(await host.git(['-C', host.cloneDir, 'worktree', 'list'])).not.toContain(second);
    });

    it.for([
        {
            why: 'a unit names',
            keep: async (host: ControllerHost, folder: string) => {
                await writeFile(path.join(host.unitDir, 'other.service'), `[Service]\nWorkingDirectory=${folder}\n`);
                return folder;
            }
        },
        {
            why: 'a process runs in',
            keep: async (host: ControllerHost, folder: string) => {
                await host.addProcess(700, path.join(folder, 'node_modules'));
                return folder;
            }
        },
        {
            why: 'git does not list as a worktree of the clone',
            keep: async (host: ControllerHost, folder: string) => {
                await rm(path.join(host.cloneDir, '.git/worktrees', path.basename(folder)), { recursive: true });
                return folder;
            }
        },
        {
            why: 'has another name than a build',
            keep: async (host: ControllerHost, folder: string) => {
                await host.git(['-C', host.cloneDir, 'worktree', 'move', folder, `${folder}-kept`]);
                return `${folder}-kept`;
            }
        },
        {
            why: 'is a link',
            keep: async (host: ControllerHost, folder: string) => {
                const elsewhere = path.join(host.temporaryDir, 'elsewhere');
                await host.git(['-C', host.cloneDir, 'worktree', 'move', folder, elsewhere]);
                await symlink(elsewhere, folder);
                return elsewhere;
            }
        },
        {
            why: 'is outside the releases folder',
            keep: async (host: ControllerHost, folder: string) => {
                const outside = path.join(host.buildsDir, '..', path.basename(folder));
                await host.git(['-C', host.cloneDir, 'worktree', 'move', folder, outside]);
                return outside;
            }
        }
    ])('keeps a half-removed folder that $why', async ({ keep }, context) => {
        const host = await createHostRunning(context, ['second']);
        const second = await host.readRunningBuildDir();
        await host.rollOut(GOOD_RUN);
        const kept = await keep(host, second);
        await killRemoval(kept);

        await host.rollOut(GOOD_RUN);

        expect(existsSync(path.join(kept, 'node_modules/installed'))).toBe(true);
        expect(existsSync(path.join(host.cloneDir, 'build-name'))).toBe(true);
    });
});
