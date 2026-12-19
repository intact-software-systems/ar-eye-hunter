// Relative paths: each app's Vite config loads this file, and a config is loaded without the path aliases.
import {
    validatePlatformBuild,
    validatePlatformBuildCompleteness,
    type PlatformBuild,
    type PlatformBuildIssue
} from '../../../../shared/api/api-config.ts';
import { Either } from '../../../../shared/resilience/Either.ts';

// Each app's Vite build replaces this name with the define below; where nothing defined it, it names no binding.
declare const __RALLAR_PAGE_BUILD__: PlatformBuild | null;

/** The build this page was built from, or null for a page built without one, as a local build or a test. */
export function getPageBuild(): PlatformBuild | null {
    return typeof __RALLAR_PAGE_BUILD__ === 'undefined' ? null : __RALLAR_PAGE_BUILD__;
}

/**
 * The Vite `define` each app's config bakes into its pages, from the two values the API is started with: both, or
 * neither for a local build. A deploy must not ship a page with a wrong build, so any other input fails the build.
 * It lives beside `getPageBuild` so the one defined name has one owner.
 */
export function toPageBuildDefine(
    environment: Readonly<Record<string, string | undefined>>
): { readonly __RALLAR_PAGE_BUILD__: string; } {
    const build = decodePageBuildEnvironment(environment);
    if (build.left !== undefined) {
        // A Vite config is the framework's exception boundary: this one throw fails the build for all six apps.
        throw new Error(`The page build is invalid: ${build.left.join(' ')}`);
    }
    return { __RALLAR_PAGE_BUILD__: JSON.stringify(build.right) };
}

const ENVIRONMENT_NAME_BY_FIELD: Readonly<Record<keyof PlatformBuild, string>> = {
    id: 'RALLAR_BUILD_ID',
    committedAtEpochMs: 'RALLAR_BUILD_COMMITTED_AT_EPOCH_MS'
};

/** Reads the two values as the API process does: the id trimmed, the time as the number its trimmed text spells. */
function decodePageBuildEnvironment(
    environment: Readonly<Record<string, string | undefined>>
): Either<readonly string[], PlatformBuild | null> {
    const id = environment[ENVIRONMENT_NAME_BY_FIELD.id]?.trim();
    const committedAt = environment[ENVIRONMENT_NAME_BY_FIELD.committedAtEpochMs]?.trim();
    if (id === undefined && committedAt === undefined) {
        return Either.ofRight(null);
    }
    if (id === undefined || committedAt === undefined) {
        const stated = { id: id !== undefined, committedAtEpochMs: committedAt !== undefined };
        return Either.ofLeft(toEnvironmentMessages(validatePlatformBuildCompleteness(stated)));
    }
    const build = { id, committedAtEpochMs: committedAt.length === 0 ? Number.NaN : Number(committedAt) };
    const issues = validatePlatformBuild(build);
    return issues.length === 0 ? Either.ofRight(build) : Either.ofLeft(toEnvironmentMessages(issues));
}

function toEnvironmentMessages(issues: readonly PlatformBuildIssue[]): readonly string[] {
    return issues.map((issue) => `${ENVIRONMENT_NAME_BY_FIELD[issue.path]}: ${issue.message}`);
}
