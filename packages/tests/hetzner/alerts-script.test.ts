import { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { createHost, createInstalledHost, HEARTBEAT_ADDRESS, MESSAGE_ADDRESS, type AlertsTestHost } from './create-alerts-test-host.ts';
import { createControllerHost, GOOD_RUN } from './create-controller-host.ts';

const repoRoot = path.resolve(__dirname, '../../..');

describe('hosted server alerts', () => {
    it('tells a fault once and its end once, with what, since when and the runbook section', async (context) => {
        const host = await createInstalledHost(context, 'api');

        await host.message(['fault', 'api-server-8081', '60']);
        await host.message(['deliver']);
        await host.setFaultSeen('api-server-8081', 290);
        await host.message(['deliver']);
        await host.message(['fault', 'api-server-8081', '60']);
        await host.message(['deliver']);
        expect(await host.readSent()).toHaveLength(1);
        await host.setFaultSeen('api-server-8081', 310);
        await deliverTwice(host);
        await deliverTwice(host);

        const [problem, over, ...further] = await host.readSent();
        expect(problem).toContain('[api] PROBLEM: API server 8081 does not answer');
        expect(problem).toMatch(/Since about \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC\./u);
        expect(problem).toContain('Seen: Port 8081: curl: (7) Failed to connect\n');
        expect(problem).toContain('docs/hosted-server-alerts-runbook.md#api-server');
        expect(over).toContain('[api] OVER: API server 8081 does not answer');
        expect(over).toMatch(/It lasted from about \S+ \S+ UTC to about \S+ \S+ UTC\./u);
        expect(further).toEqual([]);
    });

    it('sends messages that come together as one, says what they share once, and lets no size stop them', async (context) => {
        const host = await createInstalledHost(context, 'api');
        for (const name of ['api-server-8080', 'api-server-8081', 'api-server-8082', 'postgres']) {
            await host.message(['fault', name, '60']);
        }

        await host.message(['deliver']);

        const [sent, ...further] = await host.readSent();
        expect(further).toEqual([]);
        expect(sent).toContain('[api] 4 messages');
        expect(sent).toMatch(/8080 does not[^]*8081 does not[^]*8082 does not[^]*PostgreSQL does not/u);
        expect(sent!.match(/^Since /gmu)).toHaveLength(4);
        expect(sent!.match(/#api-server$/gmu)).toHaveLength(1);
        expect(await readFile(path.join(host.directory, 'addresses.log'), 'utf8')).toBe(`${MESSAGE_ADDRESS}?overflow=split\n`);
    });

    it('says what a check saw also after a long warning of PostgreSQL', async (context) => {
        const host = await createInstalledHost(context, 'api');
        const warning = 'WARNING:  database "postgres" has a collation version mismatch\n'.repeat(5);

        await host.message(['fault', 'connections', '60'], `status failed (1) -- ${warning}60 of 100 database connections are in use`);
        await host.message(['deliver']);

        expect((await host.readSent())[0]).toMatch(/^Seen: .{0,220} 60 of 100 database connections are in use$/mu);
    });

    it('tells a fault, and its end, that could not be written at first', async (context) => {
        const host = await createInstalledHost(context, 'api');
        const outbox = path.join(host.stateDir, 'outbox');
        const breakOutbox = async () => {
            await rm(outbox, { recursive: true });
            await writeFile(outbox, '');
        };
        const repairOutbox = async () => {
            await rm(outbox);
            await mkdir(outbox);
        };

        await breakOutbox();
        await expect(host.message(['fault', 'postgres', '60'])).rejects.toThrow();
        await expect(host.message(['fault', 'postgres', '60'])).rejects.toThrow();
        await repairOutbox();
        await host.message(['fault', 'postgres', '60']);
        await host.message(['deliver']);

        await host.setFaultSeen('postgres', 310);
        await breakOutbox();
        await expect(host.message(['deliver'])).rejects.toThrow();
        await repairOutbox();
        await deliverTwice(host);

        const sent = await host.readSent();
        expect(sent).toHaveLength(2);
        expect(sent[0]).toContain('PROBLEM: PostgreSQL does not answer');
        expect(sent[1]).toContain('OVER: PostgreSQL does not answer');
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

    it('tells no fault twice and no false end after restarts, and tells the end of one that was over by then', async (context) => {
        const host = await createInstalledHost(context, 'api');
        await host.message(['fault', 'postgres', '60']);
        await host.message(['fault', 'caddy', '60']);
        await host.message(['deliver']);

        for (let restart = 0; restart < 2; restart += 1) {
            await host.setFaultSeen('postgres', 310);
            await host.setFaultSeen('caddy', 310);
            await host.message(['start']);
            await host.message(['deliver']);
        }
        await host.message(['fault', 'postgres', '60']);
        await host.message(['deliver']);
        expect(await host.readSent()).toHaveLength(1);

        await host.setFaultSeen('caddy', 310);
        await deliverTwice(host);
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

        expect(result.stdout).toBe('Alerts: not configured. Run 24-configure-alerts.sh to set them up.\n');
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
        const settingsFile = path.join(directory, 'server-settings.env');
        await writeFile(settingsFile, `RALLAR_ALERTS_URL='${MESSAGE_ADDRESS}'\n`);
        const after = await host.rollOut({ ...GOOD_RUN, environment: { ...environment, RALLAR_SERVER_SETTINGS_FILE: settingsFile } });
        expect(after.stdout).toContain('Alerts: configured');
        expect((await host.readCommands()).join('\n')).toContain('systemctl restart rallar-alerts.service');
    });

    it('are set up by a rollout with the addresses of the GitHub secrets, and tested once for each new address', async (context) => {
        const host = await createHost(context, 'games');
        const rollOut = (url: string, heartbeat: string) => host.controller(`apply_rallar_alerts "$PWD" '${url}' '${heartbeat}'`);

        const first = await rollOut(`${MESSAGE_ADDRESS}\n`, HEARTBEAT_ADDRESS);
        expect(first.stdout + first.stderr).not.toContain('secret-');
        expect(await readFile(host.secretFile, 'utf8')).toBe(
            `RALLAR_ALERTS_URL='${MESSAGE_ADDRESS}'\nRALLAR_ALERTS_HEARTBEAT_URL='${HEARTBEAT_ADDRESS}'\n`
        );
        await rollOut(MESSAGE_ADDRESS, HEARTBEAT_ADDRESS);
        expect(await host.readSent()).toHaveLength(1);

        // A secret that is gone changes nothing on the server.
        await rollOut('', '');
        await rollOut(MESSAGE_ADDRESS, '');
        expect(await host.readSent()).toHaveLength(1);
        await rollOut('', `${HEARTBEAT_ADDRESS}-2`);
        expect(await readFile(host.secretFile, 'utf8')).toBe(
            `RALLAR_ALERTS_URL='${MESSAGE_ADDRESS}'\nRALLAR_ALERTS_HEARTBEAT_URL='${HEARTBEAT_ADDRESS}-2'\n`
        );
        expect(await host.readSent()).toHaveLength(2);
    });

    it('does not fail a rollout for an address that cannot be used, and names the secret', async (context) => {
        const host = await createHost(context, 'api');

        const refused = await host.controller('apply_rallar_alerts "$PWD" "no address" ""; echo "the rollout goes on"');
        expect(refused.stdout).toContain('the rollout goes on');
        expect(refused.stderr).toMatch(/RALLAR_ALERTS_URL is not an address[^]*::warning::/u);
        const alone = await host.controller(`apply_rallar_alerts "$PWD" '' '${HEARTBEAT_ADDRESS}'; echo "the rollout goes on"`);
        expect(alone.stdout).toContain('the rollout goes on');
        expect(alone.stderr).toMatch(/::warning::.*RALLAR_ALERTS_URL/u);
        expect(await readdir(host.directory)).not.toContain('alerts.secrets.env');
    });

    it('gives no package\'s install script the addresses', async (context) => {
        const host = await createHost(context, 'control');
        await host.setUp({ RALLAR_ALERTS_URL: MESSAGE_ADDRESS, RALLAR_ALERTS_HEARTBEAT_URL: HEARTBEAT_ADDRESS });

        expect(await readFile(path.join(host.directory, 'apt-environment.log'), 'utf8')).not.toContain('secret-');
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

    it('installs its packages from the sources of Ubuntu alone', async (context) => {
        const host = await createHost(context, 'control');
        await host.setUp({ RALLAR_ALERTS_URL: MESSAGE_ADDRESS, RALLAR_ALERTS_HEARTBEAT_URL: '' });

        const calls = (await readFile(path.join(host.directory, 'apt.log'), 'utf8')).trim().split('\n');
        expect(calls).toEqual([
            expect.stringMatching(/^APT_CONFIG=\S+\/ubuntu\.conf update$/u),
            expect.stringMatching(/^APT_CONFIG=\S+\/ubuntu\.conf install -y monit apprise /u)
        ]);
    });

    it('says in words that the test message could not be delivered', async (context) => {
        const host = await createHost(context, 'control');
        await host.failCommand('apprise');

        await expect(host.setUp({ RALLAR_ALERTS_URL: MESSAGE_ADDRESS, RALLAR_ALERTS_HEARTBEAT_URL: '' })).rejects.toThrow(
            'The test message could not be delivered.'
        );
    });
});

/** The end of a fault is written after the messages of its round went out, so it goes with the next round. */
async function deliverTwice(host: AlertsTestHost): Promise<void> {
    await host.message(['deliver']);
    await host.message(['deliver']);
}
