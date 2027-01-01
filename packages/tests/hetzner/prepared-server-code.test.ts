import { existsSync } from 'node:fs';
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { createControllerHost, GOOD_RUN, type ControllerHost } from './create-controller-host.ts';

// Each test runs the whole rollout script one to three times, with real git and openssl.
vi.setConfig({ testTimeout: 40_000 });

const apiService = 'rallar-api-v1.service';
const toCacheDir = (buildDir: string) => `${buildDir}/node_modules/.cache/bun-transpiler`;

async function readChecks(host: ControllerHost): Promise<readonly string[]> {
    return (await host.readCommands()).filter((command) => command.startsWith('systemd-run '));
}

describe('the translated code of the API servers', () => {
    it('is written before the stop by the configuration check, which alone may write it', async (context) => {
        const host = await createControllerHost(context, 'api');

        const { stdout } = await host.rollOut(GOOD_RUN);

        const cacheDir = toCacheDir(await host.readRunningBuildDir());
        const checks = await readChecks(host);
        expect(checks).toHaveLength(3);
        for (const check of checks) {
            expect(check).toContain(`--property=Environment=BUN_RUNTIME_TRANSPILER_CACHE_PATH=${cacheDir} `);
            expect(check).toContain(`--property=ReadWritePaths=${cacheDir} `);
        }
        const commands = await host.readCommands();
        const preparation = commands.indexOf(`runuser -u rallar -- mkdir -p -- ${cacheDir}`);
        expect(preparation).toBeGreaterThan(-1);
        expect(preparation).toBeLessThan(commands.indexOf(checks[0]!));
        expect(commands.lastIndexOf(checks[2]!)).toBeLessThan(commands.indexOf(`systemctl stop ${apiService}`));
        expect(await readFile(path.join(host.unitDir, apiService), 'utf8')).not.toContain('ReadWritePaths');
        expect(stdout).toContain(`The servers will start from 1 translated files in ${cacheDir}.`);
    });

    it('lies in a folder that only the owner of the build writes, also for a root with an open umask', async (context) => {
        const host = await createControllerHost(context, 'api');
        const openUmask = path.join(host.lockDir, '../open-umask');
        await writeFile(openUmask, '[[ -n "${UMASK_IS_OPEN:-}" ]] || { umask 000; export UMASK_IS_OPEN=1; }\n');

        await host.rollOut({ ...GOOD_RUN, environment: { BASH_ENV: openUmask } });

        const { mode } = await stat(toCacheDir(await host.readRunningBuildDir()));
        expect((mode & 0o777).toString(8)).toBe('755');
    });

    it.for([
        { state: 'the disk is full', lines: `echo 'No space left on device' >&2; exit 1` },
        { state: 'a file is in its place', lines: 'echo >"$(dirname -- "${@: -1}")"' },
        { state: 'a link to itself is in its place', lines: 'ln -s .cache "$(dirname -- "${@: -1}")"' }
    ])('costs no rollout when $state, and the log says so', async ({ lines }, context) => {
        const host = await createControllerHost(context, 'api');
        await host.merge('second', true);
        await host.interceptCommand('runuser', `[[ "$*" != *bun-transpiler ]] || { ${lines}; }`);

        const { stdout, stderr } = await host.rollOut(GOOD_RUN);

        expect(stderr.split('::warning::The translated code of the new build could not be kept in')).toHaveLength(2);
        const checks = await readChecks(host);
        expect(checks).toHaveLength(3);
        for (const check of checks) {
            expect(check).toContain('--property=Environment=BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 ');
            expect(check).not.toContain('bun-transpiler');
        }
        expect(stdout).toContain('Rollout complete');
        expect((await host.readStartableBuilds())[apiService]).toBe('second');
    });

    it('costs no rollout when Bun can write nothing into it, and the log says so', async (context) => {
        const host = await createControllerHost(context, 'api');
        await host.interceptCommand(
            'systemd-run',
            'for argument; do shift; [[ "${argument}" == --property=ReadWritePaths=* ]] || set -- "$@" "${argument}"; done'
        );

        const { stdout, stderr } = await host.rollOut(GOOD_RUN);

        expect(stderr).toContain('::warning::The translated code of the new build could not be kept in');
        expect(stdout).toContain('Rollout complete');
    });

    it('does not count as a change of the build, and stays with it for an undo', async (context) => {
        const host = await createControllerHost(context, 'api');
        await host.merge('good', true);
        await host.rollOut(GOOD_RUN);
        const goodBuildDir = await host.readRunningBuildDir();
        await host.merge('bad', true);
        await host.rollOut(GOOD_RUN);
        expect(await readdir(toCacheDir(goodBuildDir))).toHaveLength(1);

        await host.undo('undo', GOOD_RUN);

        expect(await host.readRunningBuildDir()).toBe(goodBuildDir);
    });

    it.for([
        { state: 'is gone', damage: (cacheDir: string) => rm(cacheDir, { recursive: true }) },
        { state: 'has other files', damage: (cacheDir: string) => writeFile(path.join(cacheDir, 'fedcba9876543210.pile'), '') }
    ])('does not keep an undo from the kept build when it $state', async ({ damage }, context) => {
        const host = await createControllerHost(context, 'api');
        await host.merge('good', true);
        await host.rollOut(GOOD_RUN);
        const goodBuildDir = await host.readRunningBuildDir();
        await host.merge('bad', true);
        await host.rollOut(GOOD_RUN);
        await damage(toCacheDir(goodBuildDir));

        await host.undo('undo', GOOD_RUN);

        expect(await host.readRunningBuildDir()).toBe(goodBuildDir);
        expect(existsSync(`${toCacheDir(goodBuildDir)}/0123456789abcdef.pile`)).toBe(true);
    });
});

describe('the other servers', () => {
    it.for(['control', 'games'] as const)('start on %s without it', async (role, context) => {
        const host = await createControllerHost(context, role);

        const { stdout, stderr } = await host.rollOut(GOOD_RUN);

        for (const check of await readChecks(host)) {
            expect(check).toContain('--property=Environment=BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 ');
            expect(check).not.toContain('bun-transpiler');
        }
        expect(`${stdout}${stderr}`).not.toContain('translated');
    });
});
