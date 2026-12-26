/**
 * Paths that cannot change what the Fjordfall browser tests see. A path matching none of them runs
 * the tests, so a missed dependency costs runner minutes rather than a regression. Fjordfall's
 * multiplayer tests start the real API, so `apps/api-v1` and `packages/shared-server` are not here.
 * @type {readonly RegExp[]}
 */
export const FJORDFALL_UNAFFECTING_PATH_PATTERNS = Object.freeze([
    /^(?:docs|plans|playground|examples|performance-observations|\.agents)\//u,
    /\.md$/u,
    /^apps\/(?!fjordfall\/|api-v1\/)/u,
    /^packages\/(?:relic-hunters|ar-eye-hunter|shared-react|shared-rtc-bench|shared-test|tests)\//u,
    /^tests\/(?!playwright\/fjordfall\/)/u,
    /^\.github\/(?!workflows\/(?:branch|games)-release-gate\.yml$|actions\/release-gate-setup\/)/u,
    /^scripts\/(?!prepare-game-assets\/|fjordfall-lane-selection)/u
]);

const maximumDecidingPaths = 5;

/**
 * @param {readonly string[]} changedPaths
 * @returns {{ runFjordfall: boolean, decidingPaths: readonly string[] }} decidingPaths: up to five
 *   paths that matched no pattern
 */
export function resolveFjordfallSelection(changedPaths) {
    const affectingPaths = changedPaths.filter((changedPath) =>
        !FJORDFALL_UNAFFECTING_PATH_PATTERNS.some((pattern) => pattern.test(changedPath))
    );
    return {
        runFjordfall: affectingPaths.length > 0,
        decidingPaths: affectingPaths.slice(0, maximumDecidingPaths)
    };
}
