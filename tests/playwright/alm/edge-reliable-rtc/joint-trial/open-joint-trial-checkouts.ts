import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { JOINT_TRIAL_WAYS } from './to-joint-trial-runs.ts';
import { JOINT_TRIAL_TREE_RULES, openWayCheckout, runGit } from './way-trees.ts';

/**
 * `node --import tsx tests/playwright/alm/edge-reliable-rtc/joint-trial/open-joint-trial-checkouts.ts --out <directory>`
 * makes a git worktree for each way from one commit, `<directory>/T`, `/O`, `/F` and `/EB`, and installs the packages of
 * each: a borrowed `node_modules` would lead to another way's code. `run-joint-trial.ts` proves them before it runs.
 */
const { values } = parseArgs({
    options: {
        out: { type: 'string' },
        /** Of the harness and the branch's product. */
        commit: { type: 'string', default: 'HEAD' }
    }
});
if (values.out === undefined) {
    throw new Error('--out names the directory for the four checkouts');
}
const repository = await runGit(import.meta.dirname, ['rev-parse', '--show-toplevel']);
const commit = await runGit(repository, ['rev-parse', `${values.commit}^{commit}`]);
for (const way of JOINT_TRIAL_WAYS) {
    const checkout = join(resolve(values.out), way);
    await openWayCheckout({ repository, checkout, commit, way, rules: JOINT_TRIAL_TREE_RULES });
    const { status } = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: checkout, stdio: 'inherit' });
    if (status !== 0) {
        throw new Error(`The packages of ${checkout} were not installed`);
    }
    console.log(`${way}: ${checkout} at ${commit}`);
}
