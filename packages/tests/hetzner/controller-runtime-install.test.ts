import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, type TestContext } from 'vitest';
import { runOwnedTestProcess } from './owned-test-process.ts';

const repoRoot = path.resolve(__dirname, '../../..');
const installScriptPath = path.join(repoRoot, 'scripts/hosted-rallar/controller/01-install-runtime.sh');

// The script runs as root on a host, so here its PATH holds these commands only and none of the machine's.
// A redirection ignores PATH: the script must take the path it writes from RALLAR_APT_NODESOURCE_FILE.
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
const silentCommands = ['caddy', 'chmod', 'curl', 'gpg', 'install', 'npm', 'tee'];
const bashPath = '/bin/bash';

interface AptRun {
    readonly aptCommand: string;
    /** The NodeSource entries apt could read during this run. */
    readonly nodeSourceEntries: readonly string[];
}

interface StandInCommandsInput {
    readonly directory: string;
    readonly aptLog: string;
    /** What `node -v` prints once apt has run. */
    readonly nodeVersion: string;
}

async function writeCommand(directory: string, name: string, body: string): Promise<void> {
    await writeFile(path.join(directory, name), `#!${bashPath}\n${body}\n`, { mode: 0o755 });
}

async function writeStandInCommands({ directory, aptLog, nodeVersion }: StandInCommandsInput): Promise<void> {
    const recordAptRun = [
        'entries=""',
        'for source in "${APT_CONFIG}.d"/*; do',
        '  while read -r line; do [[ "${line}" == *nodesource* ]] && entries+="|${line}"; done <"${source}"',
        'done',
        `echo "$*\${entries}" >>'${aptLog}'`
    ].join('\n');

    await mkdir(directory);
    await Promise.all([
        ...realCommands.map((command) => symlink(command, path.join(directory, path.basename(command)))),
        ...silentCommands.map((name) => writeCommand(directory, name, 'exit 0')),
        writeCommand(directory, 'apt', recordAptRun),
        writeCommand(directory, 'bash', 'cat >/dev/null'),
        writeCommand(directory, 'bun', 'echo 99.0.0'),
        writeCommand(directory, 'dpkg', 'echo arm64'),
        writeCommand(directory, 'id', 'echo 0'),
        writeCommand(directory, 'node', `echo ${nodeVersion}`)
    ]);
}

async function runInstallScript(context: TestContext, nodeVersion: string): Promise<AptRun[]> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-runtime-install-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const commands = path.join(directory, 'commands');
    const ubuntuSources = path.join(directory, 'ubuntu.sources');
    const caddySources = path.join(directory, 'caddy-stable.list');
    const aptLog = path.join(directory, 'apt.log');
    await writeFile(ubuntuSources, 'Types: deb\n');
    await writeFile(caddySources, 'deb https://caddy.example any-version main\n');
    await writeStandInCommands({ directory: commands, aptLog, nodeVersion });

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

async function readDeclaredNodeMajor(): Promise<number> {
    return Number(await readFile(path.join(repoRoot, '.nvmrc'), 'utf8'));
}

describe('Hetzner controller runtime install', () => {
    // The script is copied to a host without the rest of the repository, so it cannot read `.nvmrc` there.
    it('installs nodejs from the NodeSource repository of the major .nvmrc declares', async (context) => {
        const declaredMajor = await readDeclaredNodeMajor();
        const nodeSourceEntries = [
            'deb [arch=arm64 signed-by=/usr/share/keyrings/nodesource.gpg] ' +
            `https://deb.nodesource.com/node_${declaredMajor}.x nodistro main`
        ];

        const aptRuns = await runInstallScript(context, `v${declaredMajor}.1.0`);

        // Without the update before it, the install knows no package of the new repository and keeps the old one.
        expect(aptRuns.filter((run) => run.nodeSourceEntries.length > 0)).toEqual([
            { aptCommand: 'update', nodeSourceEntries },
            { aptCommand: 'install -y nodejs', nodeSourceEntries }
        ]);
    });

    // apt succeeds without a change when the repository has no package for the host's architecture.
    it('fails when apt leaves an older Node major installed', async (context) => {
        const declaredMajor = await readDeclaredNodeMajor();

        await expect(runInstallScript(context, `v${declaredMajor - 1}.9.0`)).rejects.toThrow(
            `Node.js ${declaredMajor}.x required; found v${declaredMajor - 1}.9.0.`
        );
    });
});
