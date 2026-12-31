import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { publicOrigins } from '../../../scripts/public-apps/public-root.ts';
import {
    API_ENVIRONMENT,
    CONTROL_ENVIRONMENT,
    createControllerHost,
    GOOD_RUN,
    readDirectory,
    type ControllerHost,
    type ControllerRun
} from './create-controller-host.ts';

const relicService = 'rallar-relic-hunter-server-v1.service';

function rollOut(host: ControllerHost, check: ControllerRun['check']) {
    return host.rollOut({ ...GOOD_RUN, check });
}

function readOrigins(environment: string): readonly string[] | undefined {
    return /^CORS_ORIGINS=(.*)$/m.exec(environment)?.[1]!.split(',').toSorted();
}

function withoutOrigins(environment: string): string {
    return environment.replace(/^CORS_ORIGINS=.*$/m, '');
}

describe('the configuration check of a rollout', () => {
    it('stops nothing and changes no unit when the new build refuses its configuration', async (context) => {
        const host = await createControllerHost(context, 'games');
        const units = await readDirectory(host.unitDir);

        const refusal = await rollOut(host, 'refuses').then(() => undefined, (error: { readonly stderr: string; }) => error);

        const commands = await host.readCommands();
        expect(commands.filter((command) => /^systemctl (stop|disable|enable --now rallar|daemon-reload)/.test(command))).toEqual([]);
        expect(commands.filter((command) => command.includes('prisma'))).toEqual([]);
        expect(refusal?.stderr).toContain('RALLAR_REPLICA_LINK_CA_PATH is missing.');
        expect(refusal?.stderr).toContain(`::error::${relicService}: the new build refuses its configuration`);
        expect(await readDirectory(host.unitDir)).toEqual(units);
    });

    it('stops nothing when only the first of two builds refuses', async (context) => {
        const host = await createControllerHost(context, 'games');

        await expect(rollOut(host, 'refuses-the-first')).rejects.toThrow('the new build refuses its configuration');

        expect((await host.readCommands()).filter((command) => command.startsWith('systemctl stop'))).toEqual([]);
    });

    // Three whole rollouts as processes of their own take 2 to 4 s, and longer on a busy runner.
    it('asks with new certificates, and puts them in place only when the build accepts', { timeout: 30_000 }, async (context) => {
        const host = await createControllerHost(context, 'games');
        await rollOut(host, 'accepts');
        const present = await readDirectory(host.linkDir);
        expect(Object.keys(present)).toEqual(['ca.crt', 'link.crt', 'link.key']);
        await rm(host.authorityDir, { recursive: true });

        await expect(rollOut(host, 'refuses')).rejects.toThrow();
        expect(await readDirectory(host.linkDir)).toEqual(present);
        expect(await readdir(host.authorityDir)).toEqual([]);

        await rollOut(host, 'accepts');
        const replaced = await readDirectory(host.linkDir);
        expect(Object.keys(replaced)).toEqual(['ca.crt', 'link.crt', 'link.key']);
        expect(replaced['ca.crt']).not.toBe(present['ca.crt']);
        expect(replaced['ca.crt']).toBe((await readDirectory(host.authorityDir))['ca.crt']);
    });

    it('asks an API build with the environment this rollout would install, and leaves the live one alone', async (context) => {
        const host = await createControllerHost(context, 'api');

        await expect(rollOut(host, 'refuses')).rejects.toThrow();

        const commands = await host.readCommands();
        expect(commands.filter((command) => command.startsWith('systemd-run '))).toHaveLength(3);
        expect(commands.filter((command) => command.startsWith('systemctl stop'))).toEqual([]);
        expect(await readFile(host.apiEnvironmentFile, 'utf8')).toBe(API_ENVIRONMENT);
        const checked = await readFile(host.checkedEnvironmentFile, 'utf8');
        expect(checked).toContain('CORS_ORIGINS=https://new.example.test,');
        expect(checked).toContain('RALLAR_API_CONFIGURATION_PROFILE=prod\n');
        expect(checked).toContain('RALLAR_HOSTED_GAMES=installed\n');
        expect(checked).not.toContain('RALLAR_UNKNOWN');
        // The staged copy holds the secrets, so nothing of it may stay behind.
        expect(await readdir(host.temporaryDir)).toEqual([]);
        expect(await readdir(host.linkDir)).toEqual([]);
    });

    it('keeps the operator’s game selection in the staged API environment', async (context) => {
        const host = await createControllerHost(context, 'api');
        await writeFile(host.apiEnvironmentFile, API_ENVIRONMENT + '\nRALLAR_HOSTED_GAMES=off\n');
        await expect(rollOut(host, 'refuses')).rejects.toThrow();
        const staged = await readFile(host.checkedEnvironmentFile, 'utf8');
        expect(staged).toContain('RALLAR_HOSTED_GAMES=off\n');
        expect(staged).not.toContain('RALLAR_HOSTED_GAMES=installed');
    });

    it('asks each game server\'s build with the unit it will start with, then stops and starts both', async (context) => {
        const host = await createControllerHost(context, 'games');

        await rollOut(host, 'accepts');

        const commands = await host.readCommands();
        const checks = commands.filter((command) => command.startsWith('systemd-run '));
        expect(checks).toHaveLength(2);
        const unit = await readFile(path.join(host.unitDir, relicService), 'utf8');
        // The checked certificates and environment are the ones that go live, still in the folder they were prepared in.
        const stagedLinkDir = /CA_PATH=(\S+)\/ca\.crt/.exec(checks[0]!)![1]!;
        expect(path.dirname(path.dirname(stagedLinkDir))).toBe(host.linkDir);
        const kept = unit.split('[Service]\n')[1]!.split('\n\n')[0]!.split('\n').filter((line) =>
            !/^(Type|Restart|RestartSec|TimeoutStopSec|ExecStart)=/.test(line)
        );
        expect(kept).toContain('Environment=RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS=wss://127.0.0.1:8190');
        expect(kept).toContain('User=rallar');
        expect(checks[0]).toBe(
            `systemd-run --quiet --pipe --wait --collect --property=RuntimeMaxSec=60 ${
                kept.map((line) => `--property=${line}`).join(' ')
                    .replaceAll(`=${host.linkDir}/`, `=${stagedLinkDir}/`)
                    .replace(`=${host.relicEnvironmentFile} `, `=${path.dirname(stagedLinkDir)}/relic.env `)
            } ` +
                '/usr/local/bin/bun run src/check-configuration.ts'
        );
        expect(checks[1]).toContain('--property=Environment=RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS=wss://127.0.0.1:8191 ');
        const lastCheck = commands.lastIndexOf(checks[1]!);
        expect(commands.indexOf(`systemctl stop ${relicService}`)).toBeGreaterThan(lastCheck);
        expect(commands.indexOf(`systemctl enable --now ${relicService}`)).toBeGreaterThan(lastCheck);
    });

    it('lets both game servers answer their pages on every address of the two games, once the new build accepts that', async (context) => {
        const host = await createControllerHost(context, 'games');
        const environmentFiles = [host.relicEnvironmentFile, host.arEyeEnvironmentFile];
        const readEnvironments = () => Promise.all(environmentFiles.map((file) => readFile(file, 'utf8')));
        const before = await readEnvironments();
        const origins = ['ar-eye-hunter', 'relic-hunters-v1'].flatMap(publicOrigins).toSorted();

        await expect(rollOut(host, 'refuses')).rejects.toThrow();
        expect(await readEnvironments()).toEqual(before);
        expect(readOrigins(await readFile(host.checkedEnvironmentFile, 'utf8'))).toEqual(origins);

        await rollOut(host, 'accepts');
        const after = await readEnvironments();
        expect(after.map(readOrigins)).toEqual([origins, origins]);
        expect(after.map(withoutOrigins)).toEqual(before.map(withoutOrigins));
    });

    it('gives each game server the browser origins the operator names for it', async (context) => {
        const host = await createControllerHost(context, 'games');

        await host.rollOut({
            ...GOOD_RUN,
            environment: {
                RALLAR_RELIC_CORS_ORIGINS: 'https://relic.example.test',
                RALLAR_AR_EYE_CORS_ORIGINS: 'https://ar-eye.example.test'
            }
        });

        expect(readOrigins(await readFile(host.relicEnvironmentFile, 'utf8'))).toEqual(['https://relic.example.test']);
        expect(readOrigins(await readFile(host.arEyeEnvironmentFile, 'utf8'))).toEqual(['https://ar-eye.example.test']);
    });

    it('leaves the servers and their folder alone for a build that cannot be asked', async (context) => {
        const host = await createControllerHost(context, 'games');
        await host.merge('unasked', false);

        await expect(rollOut(host, 'accepts')).rejects.toThrow('apps/ar-eye-hunter-server-v1 has no configuration check');

        const commands = await host.readCommands();
        expect(commands.filter((command) => /^systemctl stop|^(npm|runuser) /.test(command))).toEqual([]);
    });
});

describe('a restart by hand', () => {
    it('stops nothing when the running build refuses what an operator set, and restarts when it accepts', async (context) => {
        const host = await createControllerHost(context, 'games');
        await rollOut(host, 'accepts');

        await expect(host.restart('refuses')).rejects.toThrow('the new build refuses its configuration');
        expect((await host.readCommands()).filter((command) => /^systemctl (stop|restart)/.test(command))).toEqual([]);

        await host.restart('accepts');
        expect(await host.readCommands()).toContain(`systemctl restart ${relicService}`);
    });
});

describe('the rollout of the control server', () => {
    it('stops and starts the control server alone, and keeps its tokens', async (context) => {
        const host = await createControllerHost(context, 'control');

        const { stdout } = await rollOut(host, 'accepts');

        expect((await host.readCommands()).filter((command) => /^systemctl (?!status)|prisma/.test(command))).toEqual([
            'systemctl stop rallar-black-box-control.service',
            'systemctl daemon-reload',
            'systemctl enable --now rallar-black-box-control.service',
            'systemctl reload caddy.service'
        ]);
        expect(await readFile(host.controlEnvironmentFile, 'utf8')).toBe(
            CONTROL_ENVIRONMENT.replace('https://old.example.test', 'https://blackbox.rallar.intactss.com')
        );
        expect(stdout).toContain('Rollout complete');
    });

    it('stops and copies nothing when the new build refuses its configuration', async (context) => {
        const host = await createControllerHost(context, 'control');
        await writeFile(path.join(host.controlStateDir, 'control-snapshot.json'), 'what the old build stored');
        const unitsBefore = await readDirectory(host.unitDir);

        await expect(rollOut(host, 'refuses')).rejects.toMatchObject({
            stderr: expect.stringContaining('::error::rallar-black-box-control.service: the new build refuses its configuration')
        });

        const commands = await host.readCommands();
        expect(commands.filter((command) => command.startsWith('systemd-run '))).toEqual([
            expect.stringMatching(/ --property=EnvironmentFile=\/etc\/rallar\/control-server\.env .*\/usr\/local\/bin\/bun run src\/check-configuration\.ts$/)
        ]);
        expect(commands.filter((command) => /^systemctl (?!status)/.test(command))).toEqual([]);
        expect(await readDirectory(host.unitDir)).toEqual(unitsBefore);
        expect(await readdir(host.controlStateDir)).toEqual(['control-snapshot.json']);
        expect(await readdir(host.temporaryDir)).toEqual([]);
    });

    it('copies the stored runs before it stops the server, names the copy and keeps the last five', async (context) => {
        const host = await createControllerHost(context, 'control');
        const snapshotFile = path.join(host.controlStateDir, 'control-snapshot.json');
        await writeFile(snapshotFile, 'what the old build stored');
        for (const day of ['01', '02', '03', '04', '05']) {
            await writeFile(path.join(host.controlStateDir, `control-snapshot.json.before-202601${day}T000000Z`), day);
        }
        const commit = await host.merge('second', true);

        const { stdout } = await rollOut(host, 'accepts');

        const copies = (await readdir(host.controlStateDir)).filter((name) => name !== 'control-snapshot.json').sort();
        expect(copies).toHaveLength(5);
        expect(copies[0]).toBe('control-snapshot.json.before-20260102T000000Z');
        const copy = path.join(host.controlStateDir, copies[4]!);
        expect(await readFile(copy, 'utf8')).toBe('what the old build stored');
        expect(await readFile(snapshotFile, 'utf8')).toBe('what the old build stored');
        expect(copy).toMatch(new RegExp(`\\.before-\\d{8}T\\d{6}Z-${commit.slice(0, 7)}$`));
        expect(stdout).toContain(`::notice::The stored runs from before this rollout are in ${copy}`);
    });

    it('stops nothing when the stored runs cannot be copied', async (context) => {
        const host = await createControllerHost(context, 'control');
        // A folder is no file to copy, for root as well.
        await mkdir(path.join(host.controlStateDir, 'control-snapshot.json'));

        await expect(rollOut(host, 'accepts')).rejects.toThrow();

        expect((await host.readCommands()).filter((command) => /^systemctl (?!status)/.test(command))).toEqual([]);
        expect(await readdir(host.controlStateDir)).toEqual(['control-snapshot.json']);
    });
});
