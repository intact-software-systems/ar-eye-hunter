import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, type TestContext } from 'vitest';

import { createControllerHost, GOOD_RUN } from './create-controller-host.ts';
import { runOwnedTestProcess, type OwnedTestProcessOutcome } from './owned-test-process.ts';

const repoRoot = path.resolve(__dirname, '../../..');
const controllerDirectory = path.join(repoRoot, 'scripts/hosted-rallar/controller');
const MESSAGE_ADDRESS = 'json://user:secret-token@messages.example.test/';
const HEARTBEAT_ADDRESS = 'https://outside.example.test/secret-check';
const FAULT_DETAIL = 'status failed (1) -- Port 8081: curl: (7) Failed to connect';

describe('hosted server alerts', () => {
    it('tells a fault once and its end once, with what, since when and the runbook section', async (context) => {
        const host = await createInstalledHost(context, 'api');

        await host.message(['fault', 'api-server-8081', '60']);
        await host.message(['fault', 'api-server-8081', '60']);
        await host.message(['deliver']);
        await host.message(['recovered', 'api-server-8081', '0']);
        await host.message(['recovered', 'api-server-8081', '0']);
        await host.message(['deliver']);
        await host.message(['deliver']);

        const [problem, over, ...further] = await host.readSent();
        expect(problem).toContain('[api] PROBLEM: API server 8081 does not answer');
        expect(problem).toMatch(/Since about \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC\./u);
        expect(problem).toContain('Seen: Port 8081: curl: (7) Failed to connect\n');
        expect(problem).toContain('docs/hosted-server-alerts-runbook.md#api-server');
        expect(over).toContain('[api] OVER: API server 8081 does not answer');
        expect(over).toMatch(/It lasted from about \S+ \S+ UTC to about \S+ \S+ UTC\./u);
        expect(further).toEqual([]);
    });

    it('sends messages that come together as one, three at a time', async (context) => {
        const host = await createInstalledHost(context, 'api');
        for (const name of ['postgres', 'caddy', 'disk', 'memory']) {
            await host.message(['fault', name, '60']);
        }

        await host.message(['deliver']);
        await host.message(['deliver']);

        const sent = await host.readSent();
        expect(sent).toHaveLength(2);
        expect(sent[0]).toContain('[api] 3 messages');
        expect(sent[0]).toMatch(/PostgreSQL does not answer[^]*Caddy does not answer[^]*The disk is nearly full/u);
        expect(sent[1]).toContain('[api] PROBLEM: Memory is nearly full');
    });

    it('sends a fault that Monit records while the delivery starts in the same message', async (context) => {
        const host = await createInstalledHost(context, 'api');
        await host.message(['fault', 'api-server-8080', '60']);
        await host.duringNextWait(`${host.programDir}/rallar-alert-message.sh fault api-server-8081 60`);

        await host.message(['deliver']);

        const sent = await host.readSent();
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatch(/API server 8080 does not answer[^]*API server 8081 does not answer/u);
    });

    it('keeps a message that could not be delivered, and tells the outside check after 5 minutes', async (context) => {
        const host = await createInstalledHost(context, 'api');
        await host.message(['fault', 'postgres', '60']);
        await host.failCommand('apprise');
        await expect(host.message(['deliver'])).rejects.toThrow();

        await host.message(['heartbeat']);
        const outbox = path.join(host.stateDir, 'outbox');
        const [undelivered] = await readdir(outbox);
        const sixMinutesAgo = new Date(Date.now() - 360_000);
        await utimes(path.join(outbox, undelivered!), sixMinutesAgo, sixMinutesAgo);
        await host.message(['heartbeat']);

        const pings = await host.readPings();
        expect(pings[0]).toContain(`url = "${HEARTBEAT_ADDRESS}"`);
        expect(pings[1]).toContain(`url = "${HEARTBEAT_ADDRESS}/fail"`);
        expect(pings[1]).toContain('PROBLEM: PostgreSQL does not answer');

        await host.repairCommand('apprise');
        await host.message(['deliver']);
        expect((await host.readSent()).at(-1)).toContain('PROBLEM: PostgreSQL does not answer');
    });

    it('tells no fault twice after a restart, and tells the end of one that was over by then', async (context) => {
        const host = await createInstalledHost(context, 'api');
        await host.message(['fault', 'postgres', '60']);
        await host.message(['fault', 'caddy', '60']);
        await host.message(['deliver']);

        await host.message(['recheck']);
        await host.message(['fault', 'postgres', '60']);
        await host.message(['deliver']);
        expect(await host.readSent()).toHaveLength(1);

        const sixMinutesAgo = new Date(Date.now() - 360_000);
        await utimes(path.join(host.stateDir, 'recheck/caddy'), sixMinutesAgo, sixMinutesAgo);
        await host.message(['deliver']);
        await host.message(['deliver']);
        const sent = await host.readSent();
        expect(sent).toHaveLength(2);
        expect(sent[1]).toContain('[api] OVER: Caddy does not answer');
    });

    it('never shows an address in the arguments of a process', async (context) => {
        const host = await createInstalledHost(context, 'api');
        await host.message(['test']);
        await host.message(['heartbeat']);

        expect(await host.readArguments()).not.toContain('secret-');
    });

    it.for(['api', 'control', 'games'])('has words and a runbook section for every check of the role %s', async (role, context) => {
        const host = await createInstalledHost(context, role);
        const configuration = await readFile(path.join(host.programDir, 'monitrc'), 'utf8');
        const names = [...configuration.matchAll(/ fault (\S+) /gu)].map((match) => match[1]!);
        const runbook = await readFile(path.join(repoRoot, 'docs/hosted-server-alerts-runbook.md'), 'utf8');
        const sections = [...runbook.matchAll(/^## (.+)$/gmu)].map((match) => match[1]!.toLowerCase().replaceAll(' ', '-'));

        expect(names).toEqual(expect.arrayContaining(['caddy', 'certificate', 'memory', 'disk', 'inodes']));
        for (const name of names) {
            await host.message(['fault', name, '60']);
            await host.message(['deliver']);
            const sent = (await host.readSent()).at(-1)!;
            expect(sent).not.toContain('Not known.');
            expect(sections).toContain(/runbook\.md#(\S+)/u.exec(sent)![1]);
        }
    });

    // Monit takes any process with the number in its pid file for itself, sends it a signal that ends it, and stops.
    it('keeps the pid file where no reboot leaves it', async (context) => {
        const host = await createInstalledHost(context, 'api');

        const configuration = await readFile(path.join(host.programDir, 'monitrc'), 'utf8');
        const unit = await readFile(path.join(host.directory, 'units/rallar-alerts.service'), 'utf8');

        const runtimeDirectory = /^RuntimeDirectory=(.+)$/mu.exec(unit)?.[1];
        expect(configuration).toContain(`set pidfile /run/${runtimeDirectory}/monit.pid\n`);
    });

    it('leaves a host without the configuration as it is, and says so', async (context) => {
        const host = await createHost(context, 'api');

        const result = await host.controller('refresh_rallar_alerts "$PWD"; print_rallar_alerts_status');

        expect(result.stdout).toBe('Alerts: not configured. Run 23-configure-alerts.sh to set them up.\n');
        expect(await readdir(host.directory)).toEqual(['bin', 'units']);
    });

    it('is refreshed by a rollout once it is configured, and shown as not configured before', async (context) => {
        const host = await createControllerHost(context, 'control');
        const directory = path.join(host.temporaryDir, 'alerts');
        await mkdir(directory);
        const environment = {
            RALLAR_ALERTS_SECRET_FILE: path.join(directory, 'alerts.secrets.env'),
            RALLAR_ALERTS_PROGRAM_DIR: path.join(directory, 'programs'),
            RALLAR_ALERTS_STATE_DIR: path.join(directory, 'state')
        };

        await host.merge('second', true);
        const before = await host.rollOut({ ...GOOD_RUN, environment });
        expect(before.stdout).toContain('Alerts: not configured.');
        expect((await host.readCommands()).join('\n')).not.toContain('rallar-alerts');

        await writeFile(environment.RALLAR_ALERTS_SECRET_FILE, `RALLAR_ALERTS_URL='${MESSAGE_ADDRESS}'\n`);
        await host.interceptCommand('monit', 'exit 0');
        await host.merge('third', true);
        const after = await host.rollOut({ ...GOOD_RUN, environment });
        expect(after.stdout).toContain('Alerts: configured');
        expect((await host.readCommands()).join('\n')).toContain('systemctl restart rallar-alerts.service');
    });

    it('does not fail a rollout when the alerts cannot start', async (context) => {
        const host = await createInstalledHost(context, 'api');
        await host.failCommand('systemctl');

        const result = await host.controller('refresh_rallar_alerts "$PWD"; echo "the rollout goes on"');

        expect(result.stdout).toContain('the rollout goes on');
        expect(result.stderr).toContain('::warning::The alerts could not be refreshed.');
    });

    it('sets a host up without printing an address, in a file only root reads', async (context) => {
        const host = await createHost(context, 'games');

        const result = await host.setUp({ RALLAR_ALERTS_URL: MESSAGE_ADDRESS, RALLAR_ALERTS_HEARTBEAT_URL: '' });

        expect(result.stdout + result.stderr).not.toContain('secret-');
        expect(result.stdout).toContain('Outside check: not configured.');
        expect((await stat(host.secretFile)).mode & 0o777).toBe(0o600);
        expect(await host.readSent()).toEqual([expect.stringContaining('[games] TEST: alerts work')]);
        await expect(host.setUp({ RALLAR_ALERTS_URL: 'json://x/\';reboot', RALLAR_ALERTS_HEARTBEAT_URL: '' })).rejects.toThrow(
            'RALLAR_ALERTS_URL is not an address'
        );
    });
});

interface AlertsTestHost {
    readonly directory: string;
    readonly programDir: string;
    readonly stateDir: string;
    readonly secretFile: string;
    /** Runs lines after the controller's own files, with the role applied. */
    readonly controller: (lines: string) => Promise<OwnedTestProcessOutcome>;
    /** Runs the installed message program as Monit does. */
    readonly message: (args: readonly string[]) => Promise<OwnedTestProcessOutcome>;
    readonly setUp: (addresses: Readonly<Record<string, string>>) => Promise<OwnedTestProcessOutcome>;
    /** Runs a line once, when a program waits; no wait takes time on this host. */
    readonly duringNextWait: (line: string) => Promise<void>;
    readonly failCommand: (command: string) => Promise<void>;
    readonly repairCommand: (command: string) => Promise<void>;
    readonly readSent: () => Promise<readonly string[]>;
    readonly readPings: () => Promise<readonly string[]>;
    readonly readArguments: () => Promise<string>;
}

async function createInstalledHost(context: TestContext, role: string): Promise<AlertsTestHost> {
    const host = await createHost(context, role);
    await writeFile(host.secretFile, `RALLAR_ALERTS_URL='${MESSAGE_ADDRESS}'\nRALLAR_ALERTS_HEARTBEAT_URL='${HEARTBEAT_ADDRESS}'\n`);
    await host.controller('start_rallar_alerts "$PWD"');
    return host;
}

/** A host in one directory, on which the commands that reach outside only record what they were given. */
async function createHost(context: TestContext, role: string): Promise<AlertsTestHost> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-alerts-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const at = (name: string) => path.join(directory, name);
    await mkdir(at('bin'));
    await mkdir(at('units'));
    await writeCommands(at('bin'));
    const environment = {
        PATH: `${at('bin')}:${process.env.PATH}`,
        LOG_DIR: directory,
        RALLAR_CONTROLLER_ROLE: role,
        RALLAR_SYSTEMD_UNIT_DIR: at('units'),
        RALLAR_ALERTS_SECRET_FILE: at('alerts.secrets.env'),
        RALLAR_ALERTS_PROGRAM_DIR: at('programs'),
        RALLAR_ALERTS_STATE_DIR: at('state')
    };
    const run = async (args: readonly string[], further: Readonly<Record<string, string>>) =>
        await runOwnedTestProcess(context, { executable: 'bash', args, options: { cwd: controllerDirectory, env: { ...environment, ...further } } });
    return {
        directory,
        programDir: at('programs'),
        stateDir: at('state'),
        secretFile: at('alerts.secrets.env'),
        controller: async (lines) =>
            await run([
                '-Eeuo',
                'pipefail',
                '-c',
                `source ./rallar-controller-role.sh; source ./rallar-alerts.sh; apply_rallar_controller_role; ${lines}`
            ], {}),
        message: async (args) => await run([at('programs/rallar-alert-message.sh'), ...args], { MONIT_DESCRIPTION: FAULT_DETAIL }),
        setUp: async (addresses) => await run(['./23-configure-alerts.sh'], addresses),
        duringNextWait: async (line) => await writeFile(at('during-wait'), `${line}\n`),
        failCommand: async (command) => await writeFile(at(`${command}.fails`), ''),
        repairCommand: async (command) => await rm(at(`${command}.fails`)),
        readSent: async () => await readRecords(at('apprise.log')),
        readPings: async () => await readRecords(at('curl.log')),
        readArguments: async () => await readFile(at('arguments.log'), 'utf8')
    };
}

const RECORD_END = '\n--- end ---\n';

/**
 * `apprise` records its title and body; `curl` its settings from standard input and its body; both also their arguments.
 * `id` answers root, so that the set-up runs for any user.
 */
async function writeCommands(bin: string): Promise<void> {
    const failing = '[[ ! -e "$LOG_DIR/${0##*/}.fails" ]] || exit 1\n';
    const commands = {
        apprise: `${failing}printf '%s\\n' "$*" >>"$LOG_DIR/arguments.log"\n` +
            `printf '%s\\n%s${RECORD_END.replaceAll('\n', '\\n')}' "$2" "$4" >>"$LOG_DIR/apprise.log"\n[[ "$(cat "$6")" == json://* ]]\n`,
        curl: `${failing}printf '%s\\n' "$*" >>"$LOG_DIR/arguments.log"\n` +
            `{ cat; printf '%s${RECORD_END.replaceAll('\n', '\\n')}' "$*"; } >>"$LOG_DIR/curl.log"\n`,
        systemctl: `${failing}`,
        sleep: `if mv "$LOG_DIR/during-wait" "$LOG_DIR/waiting" 2>/dev/null; then bash "$LOG_DIR/waiting"; fi\n`,
        monit: '',
        'apt-get': '',
        id: 'echo 0\n'
    };
    for (const [name, lines] of Object.entries(commands)) {
        await writeFile(path.join(bin, name), `#!/usr/bin/env bash\n${lines}`);
        await chmod(path.join(bin, name), 0o755);
    }
}

async function readRecords(file: string): Promise<readonly string[]> {
    return (await readFile(file, 'utf8')).split(RECORD_END).slice(0, -1);
}
