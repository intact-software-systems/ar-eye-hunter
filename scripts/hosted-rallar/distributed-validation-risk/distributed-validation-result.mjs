/** What each downstream job has to have done, by what the selection decided. */
const expectedResults = {
    tested: { preflight: 'success', prepare: 'success', run: 'success' },
    'rolled-out': { preflight: 'success', prepare: 'success', run: 'skipped' },
    held: { preflight: 'success', prepare: 'success', run: 'skipped' },
    nothing: { preflight: 'skipped', prepare: 'skipped', run: 'skipped' }
};

export function validateDistributedValidationResult(input) {
    const decisionIssues = validateDecision(input);
    if (decisionIssues.length > 0) {
        return decisionIssues;
    }

    const outcome = resolveOutcome(input);
    const results = { preflight: input.preflightResult, prepare: input.prepareResult, run: input.runResult };
    const issues = Object.entries(expectedResults[outcome])
        .filter(([job, expected]) => results[job] !== expected)
        .map(([job, expected]) =>
            `${job} result must be ${expected} when the outcome is "${outcome}", received ${results[job]}`
        );
    // The failed jobs alone would roll out by a decision that can be out of date, so they are skipped.
    return issues.length > 0 && outcome === 'rolled-out'
        ? [...issues, 'to try again, run all jobs of the newest run on main again']
        : issues;
}

/** One sentence on what a run with a valid result did, so that a green run is not taken for a test or a rollout. */
export function toDistributedValidationOutcomeText(input) {
    switch (resolveOutcome(input)) {
        case 'tested':
            return 'The API was rolled out at this commit and the supported manifests passed against it.';
        case 'rolled-out':
            return 'The API was rolled out at this commit and states it. No manifest ran against it.';
        case 'held':
            return 'API rollouts are on hold, so nothing was rolled out and no manifest ran. ' +
                'To bring the newest commit of main to the API, start Undo API Update with "release the hold".';
        case 'nothing':
            return input.compareOutcome === 'skipped'
                ? 'Nothing ran on the servers: no manifest was selected, and the automatic update of the API is switched off.'
                : `Nothing ran on the servers: no manifest was selected and the API was not rolled out. ${input.rolloutReason}`;
    }
}

/** The comparison with the API runs only when no manifest is selected and the automatic update is on. */
function validateDecision(input) {
    if (input.selectionResult !== 'success') {
        return [`selection result must be success, received ${input.selectionResult}`];
    }
    if (input.selected === 'true') {
        return [];
    }
    if (input.selected !== 'false') {
        return [`selected must be true or false, received ${input.selected}`];
    }
    const answers = { success: ['true', 'false'], skipped: [''] }[input.compareOutcome];
    if (answers === undefined) {
        return [`the comparison with the API must be success or skipped, received ${input.compareOutcome}`];
    }
    return answers.includes(input.rolloutOnly)
        ? []
        : [`the comparison with the API is ${input.compareOutcome}, but its answer is "${input.rolloutOnly}"`];
}

function resolveOutcome(input) {
    if (input.held === 'true') {
        return 'held';
    }
    if (input.selected === 'true') {
        return 'tested';
    }
    return input.rolloutOnly === 'true' ? 'rolled-out' : 'nothing';
}
