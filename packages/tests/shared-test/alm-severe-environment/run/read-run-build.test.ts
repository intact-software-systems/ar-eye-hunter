import { describe, expect, it } from 'vitest';

import { readRunBuild, type ReadGit } from '../../../../../tests/playwright/rallar-black-box/alm-severe-environment/read-run-build.ts';

const HEAD = 'a'.repeat(40);
const MAIN = 'b'.repeat(40);

/** A checkout whose git prints these answers, by its first argument; an answer that is an error is thrown. */
function toGit(answers: Readonly<Record<string, string | Error>>): ReadGit {
    return ([command]) => {
        const answer = answers[command];
        if (answer instanceof Error) {
            throw answer;
        }
        return answer;
    };
}

describe('the build a severe-environment run names', () => {
    it('is the branch commit, the main commit it holds, and whether the checkout has more than both', () => {
        const git = { 'rev-parse': `${HEAD}\n`, 'merge-base': `${MAIN}\n`, status: ' M package.json\n' };

        expect(readRunBuild(toGit(git)).right)
            .toEqual({ commit: HEAD, mainCommit: MAIN, hasUncommittedChanges: true });
        expect(readRunBuild(toGit({ ...git, status: '' })).right?.hasUncommittedChanges).toBe(false);
    });

    it('is refused with the reason for each commit that cannot be read, an empty answer among them', () => {
        const refused = readRunBuild(toGit({
            'rev-parse': '\n',
            'merge-base': new Error('fatal: Not a valid object name origin/main'),
            status: ''
        }));

        expect(refused.left).toEqual([
            expect.stringContaining('the commit of the checkout cannot be read'),
            expect.stringContaining('Not a valid object name origin/main')
        ]);
    });
});
