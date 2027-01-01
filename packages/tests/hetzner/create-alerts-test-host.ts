import { chmod, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess, type OwnedTestProcessOutcome } from './owned-test-process.ts';

const controllerDirectory = path.resolve(__dirname, '../../../scripts/hosted-rallar/controller');
export const MESSAGE_ADDRESS = 'json://user:secret-token@messages.example.test/';
export const HEARTBEAT_ADDRESS = 'https://outside.example.test/secret-check';
const FAULT_DETAIL = 'status failed (1) -- Port 8081: curl: (7) Failed to connect';

export interface AlertsTestHost {
    readonly directory: string;
    readonly programDir: string;
    readonly stateDir: string;
    readonly secretFile: string;
    /** Runs lines after the controller's own files, with the role applied. */
    readonly controller: (lines: string) => Promise<OwnedTestProcessOutcome>;
    /** Runs the installed message program as Monit does, with what Monit says of the check. */
    readonly message: (args: readonly string[], detail?: string) => Promise<OwnedTestProcessOutcome>;
    /** Runs an installed check as Monit does; it rejects when the check fails. */
    readonly check: (args: readonly string[]) => Promise<OwnedTestProcessOutcome>;
    /** Makes a fault look as if Monit last saw it this many seconds ago. */
    readonly setFaultSeen: (name: string, secondsAgo: number) => Promise<void>;
    /** Bash lines that answer every query, which is in `$query`. Without them PostgreSQL does not answer. */
    readonly answerPostgres: (lines: string) => Promise<void>;
    readonly setUp: (addresses: Readonly<Record<string, string>>) => Promise<OwnedTestProcessOutcome>;
    /** Runs a line once, when a program waits; no wait takes time on this host. */
    readonly duringNextWait: (line: string) => Promise<void>;
    readonly failCommand: (command: string) => Promise<void>;
    readonly repairCommand: (command: string) => Promise<void>;
    readonly readSent: () => Promise<readonly string[]>;
    readonly readPings: () => Promise<readonly string[]>;
    readonly readArguments: () => Promise<string>;
}

export async function createInstalledHost(
    context: TestContext,
    role: string,
    further: Readonly<Record<string, string>> = {}
): Promise<AlertsTestHost> {
    const host = await createHost(context, role, further);
    await writeFile(host.secretFile, `RALLAR_ALERTS_URL='${MESSAGE_ADDRESS}'\nRALLAR_ALERTS_HEARTBEAT_URL='${HEARTBEAT_ADDRESS}'\n`);
    await host.controller('start_rallar_alerts "$PWD"');
    return host;
}

/** A host in one directory, on which the commands that reach outside only record what they were given. */
export async function createHost(
    context: TestContext,
    role: string,
    further: Readonly<Record<string, string>> = {}
): Promise<AlertsTestHost> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-alerts-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const at = (name: string) => path.join(directory, name);
    await mkdir(at('bin'));
    await mkdir(at('units'));
    await writeCommands(at('bin'));
    await writeFile(at('bin/ubuntu.sources'), '');
    const environment = {
        PATH: `${at('bin')}:${process.env.PATH}`,
        LOG_DIR: directory,
        RALLAR_CONTROLLER_ROLE: role,
        RALLAR_SYSTEMD_UNIT_DIR: at('units'),
        RALLAR_ALERTS_SECRET_FILE: at('alerts.secrets.env'),
        RALLAR_ALERTS_PROGRAM_DIR: at('programs'),
        RALLAR_ALERTS_STATE_DIR: at('state'),
        RALLAR_APT_UBUNTU_SOURCES_FILE: at('bin/ubuntu.sources'),
        ...further
    };
    const run = async (args: readonly string[], addresses: Readonly<Record<string, string>>) =>
        await runOwnedTestProcess(context, { executable: 'bash', args, options: { cwd: controllerDirectory, env: { ...environment, ...addresses } } });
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
        message: async (args, detail = FAULT_DETAIL) => await run([at('programs/rallar-alert-message.sh'), ...args], { MONIT_DESCRIPTION: detail }),
        check: async (args) => await run([at('programs/rallar-alert-check.sh'), ...args], {}),
        setFaultSeen: async (name, secondsAgo) => {
            const seen = new Date(Date.now() - secondsAgo * 1000);
            await utimes(at(`state/open/${name}`), seen, seen);
        },
        answerPostgres: async (lines) => await writeFile(at('postgres.sh'), `query="\${!#}"\n${lines}\n`),
        setUp: async (addresses) => await run(['./24-configure-alerts.sh'], addresses),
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
    const recordEnd = RECORD_END.replaceAll('\n', '\\n');
    const failing = '[[ ! -e "$LOG_DIR/${0##*/}.fails" ]] || exit 1\n';
    const commands = {
        apprise: `${failing}printf '%s\\n' "$*" >>"$LOG_DIR/arguments.log"\n` +
            `printf '%s\\n%s${recordEnd}' "$2" "$4" >>"$LOG_DIR/apprise.log"\n[[ "$(cat "$6" | tee -a "$LOG_DIR/addresses.log")" == json://* ]]\n`,
        curl: `${failing}printf '%s\\n' "$*" >>"$LOG_DIR/arguments.log"\n` +
            `{ cat; printf '%s${recordEnd}' "$*"; } >>"$LOG_DIR/curl.log"\n`,
        systemctl: `${failing}`,
        sleep: `if mv "$LOG_DIR/during-wait" "$LOG_DIR/waiting" 2>/dev/null; then bash "$LOG_DIR/waiting"; fi\n`,
        monit: '',
        'apt-get': `printf '%s\\n' "APT_CONFIG=\${APT_CONFIG:-} $*" >>"$LOG_DIR/apt.log"\nenv >>"$LOG_DIR/apt-environment.log"\n`,
        // The program that changes to the user postgres: only its last part, psql, matters here.
        setpriv: 'while [[ "$1" != psql ]]; do shift; done\nexec "$@"\n',
        psql: '[[ -e "$LOG_DIR/postgres.sh" ]] || { echo "psql: error: connection refused" >&2; exit 2; }\nsource "$LOG_DIR/postgres.sh"\n',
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
