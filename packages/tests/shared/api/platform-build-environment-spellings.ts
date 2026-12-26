import type { PlatformBuild } from '@shared/api/api-config.ts';

export const COMMIT_ID = 'b1d5e0c4a7f2963e8d0b1c2a3f4e5d6c7b8a9f01';
export const BUILD: PlatformBuild = { id: COMMIT_ID, committedAtEpochMs: 1_799_999_000_000 };
export const BUILD_ENVIRONMENT = { RALLAR_BUILD_ID: COMMIT_ID, RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '1799999000000' };

export interface PlatformBuildEnvironmentSpelling {
    readonly name: string;
    readonly environment: Readonly<Record<string, string>>;
    /** The variable every reader names as refused; undefined where each reads it as `BUILD`. */
    readonly refusedName: 'RALLAR_BUILD_ID' | 'RALLAR_BUILD_COMMITTED_AT_EPOCH_MS' | undefined;
}

function accepted(name: string, override: Readonly<Record<string, string>>): PlatformBuildEnvironmentSpelling {
    return { name, environment: { ...BUILD_ENVIRONMENT, ...override }, refusedName: undefined };
}

function refused(
    name: string,
    environment: Readonly<Record<string, string>>,
    refusedName: NonNullable<PlatformBuildEnvironmentSpelling['refusedName']>
): PlatformBuildEnvironmentSpelling {
    return { name, environment, refusedName };
}

/** The spellings of the two build variables, which the API process, the control server and each page's build must read alike. */
export const PLATFORM_BUILD_ENVIRONMENT_SPELLINGS: readonly PlatformBuildEnvironmentSpelling[] = [
    accepted('the deploy\'s spelling', {}),
    accepted('a commit id with surrounding whitespace', { RALLAR_BUILD_ID: ` ${COMMIT_ID}\n` }),
    accepted('a commit time with surrounding whitespace', { RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: ' 1799999000000 ' }),
    accepted('a commit time in exponent form', { RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '1.799999e12' }),
    refused('the commit id alone', { RALLAR_BUILD_ID: COMMIT_ID }, 'RALLAR_BUILD_COMMITTED_AT_EPOCH_MS'),
    refused('the commit time alone', { RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '1799999000000' }, 'RALLAR_BUILD_ID'),
    refused('an empty commit id', { ...BUILD_ENVIRONMENT, RALLAR_BUILD_ID: '' }, 'RALLAR_BUILD_ID'),
    refused('an abbreviated commit id', { ...BUILD_ENVIRONMENT, RALLAR_BUILD_ID: COMMIT_ID.slice(0, 12) }, 'RALLAR_BUILD_ID'),
    refused('an upper-case commit id', { ...BUILD_ENVIRONMENT, RALLAR_BUILD_ID: COMMIT_ID.toUpperCase() }, 'RALLAR_BUILD_ID'),
    refused(
        'a blank commit time',
        { ...BUILD_ENVIRONMENT, RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: ' ' },
        'RALLAR_BUILD_COMMITTED_AT_EPOCH_MS'
    ),
    refused(
        'a commit time in seconds with a fraction',
        { ...BUILD_ENVIRONMENT, RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '1799999000.5' },
        'RALLAR_BUILD_COMMITTED_AT_EPOCH_MS'
    ),
    refused(
        'a negative commit time',
        { ...BUILD_ENVIRONMENT, RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: '-1' },
        'RALLAR_BUILD_COMMITTED_AT_EPOCH_MS'
    ),
    refused(
        'a commit time that is not a number',
        { ...BUILD_ENVIRONMENT, RALLAR_BUILD_COMMITTED_AT_EPOCH_MS: 'yesterday' },
        'RALLAR_BUILD_COMMITTED_AT_EPOCH_MS'
    )
];
