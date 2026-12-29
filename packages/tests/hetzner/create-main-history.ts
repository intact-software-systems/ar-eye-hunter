import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess } from './owned-test-process.ts';
import { runWorkflowJob } from './run-workflow-steps.ts';

export interface MainHistory {
    readonly directory: string;
    /** Merges files to `main` on GitHub and returns the commit. */
    readonly commit: (...files: readonly string[]) => Promise<string>;
    /** Leaves the clone as `actions/checkout` does: `origin/main` is the run's own commit, also when `main` went on. */
    readonly checkOut: (commit: string) => Promise<void>;
}

export interface MainRunInput {
    readonly workflow: string;
    readonly job: string;
    /** The steps to run; every step when absent. */
    readonly stepNames?: readonly string[];
    readonly expressions: Readonly<Record<string, string>>;
    /** The commit the run is for. */
    readonly deployed: string;
    /** What each public address answers, call by call and then the last again: a commit, `unstated`, or `unreachable`. */
    readonly running: Readonly<Record<string, readonly string[]>>;
}

export interface MainRun {
    readonly jobOutputs: Readonly<Record<string, string>>;
    readonly summary: string;
}

/** A `main` on GitHub with a clone of it, and servers that state the build a test gives them. */
export async function createMainHistory(context: TestContext): Promise<MainHistory> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-main-history-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const source = path.join(directory, 'source');
    await Promise.all(['source', 'bin', 'builds'].map((name) => mkdir(path.join(directory, name))));
    await writeFile(
        path.join(directory, 'bin/curl'),
        `#!/usr/bin/env bash
address="\${!#}"
answers="${directory}/builds/\${address//\\//_}"
[[ -s "$answers" ]] || exit 6
build="$(head -n 1 "$answers")"
[[ "$(wc -l < "$answers")" -eq 1 ]] || sed -i 1d "$answers"
[[ "$build" != unreachable ]] || exit 22
[[ "$build" == unstated ]] && echo '{"build":null}' || printf '{"build":{"id":"%s"}}' "$build"
`,
        { mode: 0o755 }
    );
    await writeFile(path.join(directory, 'bin/sleep'), '#!/usr/bin/env bash\n', { mode: 0o755 });
    const git = async (...args: readonly string[]) => {
        const result = await runOwnedTestProcess(context, {
            executable: 'git',
            args: ['-c', 'user.name=Test User', '-c', 'user.email=test@example.com', ...args],
            options: { cwd: source, env: { PATH: process.env.PATH } }
        });
        return result.stdout.trim();
    };
    await git('init', '--quiet', '--bare', path.join(directory, 'github'));
    await git('init', '--quiet', '--initial-branch=main');
    await git('remote', 'add', 'origin', path.join(directory, 'github'));
    let revision = 0;
    const commit = async (...files: readonly string[]) => {
        revision += 1;
        for (const file of files) {
            await mkdir(path.dirname(path.join(source, file)), { recursive: true });
            await writeFile(path.join(source, file), String(revision));
        }
        await git('add', '.');
        await git('commit', '--quiet', '-m', files.join(' '));
        await git('push', '--quiet', 'origin', 'main');
        return await git('rev-parse', 'HEAD');
    };
    const checkOut = async (deployed: string) => {
        await git('update-ref', 'refs/remotes/origin/main', deployed);
    };
    return { directory, commit, checkOut };
}

/** Runs a workflow's own steps against that `main` and returns the job's outputs, with the summary they wrote. */
export async function runAgainstMain(
    context: TestContext,
    history: MainHistory,
    input: MainRunInput
): Promise<MainRun> {
    const at = (name: string) => path.join(history.directory, name);
    await history.checkOut(input.deployed);
    await writeFile(at('summary'), '');
    for (const [address, answers] of Object.entries(input.running)) {
        await writeFile(at(`builds/${address.replaceAll('/', '_')}`), `${answers.join('\n')}\n`);
    }
    const { jobOutputs } = await runWorkflowJob(context, {
        workflow: input.workflow,
        job: input.job,
        stepNames: input.stepNames,
        expressions: input.expressions,
        cwd: at('source'),
        environment: {
            PATH: `${at('bin')}:${process.env.PATH}`,
            GITHUB_STEP_SUMMARY: at('summary')
        }
    });
    return { jobOutputs, summary: await readFile(at('summary'), 'utf8') };
}
