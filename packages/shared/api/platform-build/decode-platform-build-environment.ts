// Relative paths: each app's Vite config loads this file, and a config is loaded without the path aliases.
import { Either } from '../../resilience/Either.ts';
import {
    validatePlatformBuild,
    validatePlatformBuildCompleteness,
    type PlatformBuild,
    type PlatformBuildIssue
} from '../api-config.ts';

const ENVIRONMENT_NAME_BY_FIELD: Readonly<Record<keyof PlatformBuild, string>> = {
    id: 'RALLAR_BUILD_ID',
    committedAtEpochMs: 'RALLAR_BUILD_COMMITTED_AT_EPOCH_MS'
};

/**
 * Reads the two build values as the API process does: the id trimmed, the time as the number its trimmed text spells.
 * Null where neither is set; a message names the variable it refuses.
 */
export function decodePlatformBuildEnvironment(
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
