import { load } from 'js-yaml';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

interface ActionStep {
    readonly name?: string;
    readonly run?: string;
}

interface ActionDocument {
    readonly runs: { readonly steps: readonly ActionStep[]; };
}

interface FakeRunner {
    readonly root: string;
    readonly hasUbuntuSource: boolean;
    readonly transientInstallFailures: number;
}

const repoRoot = path.resolve(__dirname, '../../..');
const setupPath = path.join(repoRoot, '.github/actions/release-gate-setup/action.yml');
const installStep = (load(readFileSync(setupPath, 'utf8')) as ActionDocument).runs.steps
    .find((step) => step.name === 'Install Playwright Chromium');
const fakeRoots: string[] = [];

// A fake apt: `apt-cache policy` lists an Ubuntu origin only when the runner came up with one or a step has
// since written a source naming the Ubuntu archive, and Playwright's install finds its packages only then.
const FAKE_COMMANDS: Readonly<Record<string, string>> = {
    'apt-get': 'echo "apt-get $*" >>"$FAKE_APT/calls.log"',
    'apt-cache': [
        'echo " 500 https://packages.microsoft.com/ubuntu/26.04/prod resolute/main amd64 Packages"',
        'echo "     release o=microsoft-ubuntu-resolute-prod resolute,a=resolute,n=resolute,c=main,b=amd64"',
        'if [ -e "$FAKE_APT/runner-has-ubuntu-source" ] || grep -qs "URIs: http://archive.ubuntu.com/ubuntu/" "$FAKE_APT"/sources.list.d/*; then',
        '  echo " 500 http://archive.ubuntu.com/ubuntu resolute/universe amd64 Packages"',
        '  echo "     release v=26.04,o=Ubuntu,a=resolute,n=resolute,l=Ubuntu,c=universe,b=amd64"',
        'fi'
    ].join('\n'),
    dpkg: '[ "$1" = --print-architecture ] && echo amd64',
    lsb_release: '[ "$1" = -cs ] && echo resolute',
    npx: [
        'echo "npx $*" >>"$FAKE_APT/calls.log"',
        'failures="$(cat "$FAKE_APT/transient-failures")"',
        'if [ "$failures" -gt 0 ]; then echo $((failures - 1)) >"$FAKE_APT/transient-failures"; echo "E: Failed to fetch"; exit 1; fi',
        'case "$(apt-cache policy)" in *o=Ubuntu,*) exit 0 ;; esac',
        'echo "E: Unable to locate package fonts-unifont"; echo "Error: Installation process exited with code: 100"; exit 1'
    ].join('\n'),
    sleep: 'echo "sleep $*" >>"$FAKE_APT/calls.log"',
    sudo: 'echo "sudo $*" >>"$FAKE_APT/calls.log"\nexec "$@"',
    tee: 'cat >"$FAKE_APT/sources.list.d/$(basename "$1")"'
};

function createFakeRunner(input: Omit<FakeRunner, 'root'>): FakeRunner {
    const root = mkdtempSync(path.join(tmpdir(), 'rallar-fake-apt-'));
    fakeRoots.push(root);
    mkdirSync(path.join(root, 'bin'));
    mkdirSync(path.join(root, 'sources.list.d'));
    writeFileSync(path.join(root, 'calls.log'), '');
    writeFileSync(path.join(root, 'transient-failures'), String(input.transientInstallFailures));
    if (input.hasUbuntuSource) {
        writeFileSync(path.join(root, 'runner-has-ubuntu-source'), '');
    }
    for (const [command, body] of Object.entries(FAKE_COMMANDS)) {
        const commandPath = path.join(root, 'bin', command);
        writeFileSync(commandPath, `#!/bin/bash\n${body}\n`);
        chmodSync(commandPath, 0o755);
    }
    return { root, ...input };
}

function runInstallStep(runner: FakeRunner): SpawnSyncReturns<string> {
    // GitHub runs a composite step's `shell: bash` as `bash --noprofile --norc -eo pipefail {0}`.
    return spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', installStep?.run ?? ''], {
        encoding: 'utf8',
        env: { FAKE_APT: runner.root, PATH: `${path.join(runner.root, 'bin')}:/usr/bin:/bin` }
    });
}

function readCalls(runner: FakeRunner): string[] {
    return readFileSync(path.join(runner.root, 'calls.log'), 'utf8').split('\n').filter((line) => line !== '');
}

function readWrittenSources(runner: FakeRunner): Record<string, string> {
    const directory = path.join(runner.root, 'sources.list.d');
    return Object.fromEntries(readdirSync(directory).map((name) => [name, readFileSync(path.join(directory, name), 'utf8')]));
}

afterEach(() => {
    for (const root of fakeRoots.splice(0)) {
        rmSync(root, { recursive: true, force: true });
    }
});

describe('Release Gate lane setup: Playwright install', () => {
    const install = 'npx playwright install --with-deps chromium';

    it('installs once and leaves the apt sources alone on a runner that came up with the Ubuntu archive', () => {
        const runner = createFakeRunner({ hasUbuntuSource: true, transientInstallFailures: 0 });

        const result = runInstallStep(runner);

        expect(result.status, result.stdout + result.stderr).toBe(0);
        expect(readCalls(runner).filter((call) => call === install)).toHaveLength(1);
        expect(readWrittenSources(runner)).toEqual({});
    });

    it('restores the Ubuntu archive on a runner whose only apt source is packages.microsoft.com, then installs', () => {
        const runner = createFakeRunner({ hasUbuntuSource: false, transientInstallFailures: 0 });

        const result = runInstallStep(runner);
        const sources = Object.values(readWrittenSources(runner)).join('\n');

        expect(result.status, result.stdout + result.stderr).toBe(0);
        expect(result.stdout).toContain('::warning::');
        expect(sources).toContain('URIs: http://archive.ubuntu.com/ubuntu/\nSuites: resolute resolute-updates resolute-backports');
        expect(sources).toContain('URIs: http://security.ubuntu.com/ubuntu/\nSuites: resolute-security');
        expect(sources.match(/Components: main universe restricted multiverse/gu)).toHaveLength(2);
        expect(sources.match(/Signed-By: \/usr\/share\/keyrings\/ubuntu-archive-keyring\.gpg/gu)).toHaveLength(2);
        expect(readCalls(runner).indexOf('sudo apt-get update')).toBeLessThan(readCalls(runner).indexOf(install));
    });

    it('retries an install that failed transiently', () => {
        const runner = createFakeRunner({ hasUbuntuSource: true, transientInstallFailures: 1 });

        const result = runInstallStep(runner);

        expect(result.status, result.stdout + result.stderr).toBe(0);
        expect(readCalls(runner).filter((call) => call === install)).toHaveLength(2);
    });

    it('fails the lane after three failed attempts', () => {
        const runner = createFakeRunner({ hasUbuntuSource: true, transientInstallFailures: 5 });

        const result = runInstallStep(runner);

        expect(result.status).not.toBe(0);
        expect(readCalls(runner).filter((call) => call === install)).toHaveLength(3);
        expect(readCalls(runner).filter((call) => call.startsWith('sleep '))).toEqual(['sleep 15', 'sleep 30']);
    });
});
