import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { JOINT_TRIAL_WAYS } from './to-joint-trial-runs.ts';
import { JOINT_TRIAL_TREE_RULES, openWayCheckout, runGit, toWayCheckoutName } from './way-trees.ts';

/**
 * `node --import tsx tests/playwright/alm/edge-reliable-rtc/joint-trial/open-joint-trial-checkouts.ts --out <directory>`
 * makes a git worktree for each way from one commit, in `<directory>` under the way's name, and installs the packages of
 * each: a borrowed `node_modules` would lead to another way's code. With `--oldest-first` they are those of the slowed
 * page's room, whose server reads the oldest message first. `run-joint-trial.ts` proves them before it runs.
 */
const { values } = parseArgs({
    options: {
        out: { type: 'string' },
        /** Of the harness and the patches. */
        commit: { type: 'string', default: 'HEAD' },
        ways: { type: 'string', default: JOINT_TRIAL_WAYS.join(',') },
        'oldest-first': { type: 'boolean', default: false }
    }
});
if (values.out === undefined) {
    throw new Error('--out names the directory for the checkouts');
}
const ways = values.ways.split(',').map((name) => {
    const known = JOINT_TRIAL_WAYS.find((way) => way === name);
    if (known === undefined) {
        throw new Error(`--ways knows ${JOINT_TRIAL_WAYS.join(', ')}, and not ${name}`);
    }
    return known;
});
const repository = await runGit(import.meta.dirname, ['rev-parse', '--show-toplevel']);
const commit = await runGit(repository, ['rev-parse', `${values.commit}^{commit}`]);
const readsOldestFirst = values['oldest-first'];
for (const way of ways) {
    const checkout = join(resolve(values.out), toWayCheckoutName(way, readsOldestFirst));
    await openWayCheckout({ repository, checkout, commit, way, readsOldestFirst, rules: JOINT_TRIAL_TREE_RULES });
    const { status } = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: checkout, stdio: 'inherit' });
    if (status !== 0) {
        throw new Error(`The packages of ${checkout} were not installed`);
    }
    console.log(`${way}: ${checkout} at ${commit}`);
}
