import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, type TestContext } from 'vitest';
import { runOwnedTestProcess } from './owned-test-process.ts';

const repoRoot = path.resolve(__dirname, '../../..');
const installScriptPath = path.join(repoRoot, 'scripts/hosted-rallar/controller/01-install-runtime.sh');

// The script runs as root on a host, so here its PATH holds these commands only and none of the machine's.
const realCommands = [
    '/bin/cat',
    '/bin/ln',
    '/bin/mkdir',
    '/bin/rm',
    '/usr/bin/basename',
    '/usr/bin/dirname',
    '/usr/bin/env',
    '/usr/bin/mktemp'
];
const silentCommands = ['caddy', 'chmod', 'curl', 'gpg', 'install', 'node', 'npm', 'tee'];
const bashPath = '/bin/bash';

interface AptRun {
    readonly aptCommand: string;
    readonly nodeSourceEntries: readonly string[];
}

async function writeCommand(directory: string, name: string, body: string): Promise<void> {
    await writeFile(path.join(directory, name), `#!${bashPath}\n${body}\n`, { mode: 0o755 });
}

/** Runs the install script and returns, for each apt command, the NodeSource entries apt could read at that moment. */
async function runInstallScript(context: TestContext): Promise<AptRun[]> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-runtime-install-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const commands = path.join(directory, 'commands');
    const ubuntuSources = path.join(directory, 'ubuntu.sources');
    const caddySources = path.join(directory, 'caddy-stable.list');
    const aptLog = path.join(directory, 'apt.log');
    await mkdir(commands);
    await Promise.all([
        writeFile(ubuntuSources, 'Types: deb\n'),
        writeFile(caddySources, 'deb https://caddy.example any-version main\n'),
        ...realCommands.map((command) => symlink(command, path.join(commands, path.basename(command)))),
        ...silentCommands.map((name) => writeCommand(commands, name, 'exit 0')),
        writeCommand(commands, 'bash', 'cat >/dev/null'),
        writeCommand(commands, 'bun', 'echo 99.0.0'),
        writeCommand(commands, 'dpkg', 'echo arm64'),
        writeCommand(commands, 'id', 'echo 0'),
        writeCommand(
            commands,
            'apt',
            [
                'entries=""',
                'for source in "${APT_CONFIG}.d"/*; do',
                '  while read -r line; do [[ "${line}" == *nodesource* ]] && entries+="|${line}"; done <"${source}"',
                'done',
                `echo "$*\${entries}" >>'${aptLog}'`
            ].join('\n')
        )
    ]);

    await runOwnedTestProcess(context, {
        executable: bashPath,
        args: [installScriptPath],
        options: {
            env: {
                PATH: commands,
                LC_ALL: 'C',
                TMPDIR: directory,
                RALLAR_CONTROLLER_ROLE: 'control',
                RALLAR_APT_CADDY_SOURCE_FILE: caddySources,
                RALLAR_APT_NODESOURCE_FILE: path.join(directory, 'nodesource.list'),
                RALLAR_APT_UBUNTU_SOURCES_FILE: ubuntuSources
            }
        }
    });

    return (await readFile(aptLog, 'utf8')).trim().split('\n').map((line) => {
        const [aptCommand, ...nodeSourceEntries] = line.split('|');
        return { aptCommand, nodeSourceEntries };
    });
}

describe('Hetzner controller runtime install', () => {
    // The script is copied to a host without the rest of the repository, so it cannot read `.nvmrc` there.
    it('installs nodejs from the NodeSource repository of the major .nvmrc declares', async (context) => {
        const declaredMajor = (await readFile(path.join(repoRoot, '.nvmrc'), 'utf8')).trim();

        const aptRuns = await runInstallScript(context);

        expect(aptRuns).toContainEqual({
            aptCommand: 'install -y nodejs',
            nodeSourceEntries: [
                'deb [arch=arm64 signed-by=/usr/share/keyrings/nodesource.gpg] ' +
                `https://deb.nodesource.com/node_${declaredMajor}.x nodistro main`
            ]
        });
    });
});
