import type { PlatformBuild } from '@shared/api/api-config.ts';
import type { ApiV1ConfigurationValueDecoder } from './decode-api-v1-configuration-values.ts';

/** What `git rev-parse HEAD` prints: a SHA-1 or a SHA-256 object name. A page compares ids for equality. */
const FULL_COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** The rollout writes both values into each replica's unit from the checkout it starts; without them the process states none. */
export function decodeApiV1PlatformBuild(decoder: ApiV1ConfigurationValueDecoder): PlatformBuild | null {
    const idPath = 'publicApi.build.id';
    const committedAtPath = 'publicApi.build.committedAtEpochMs';
    const [hasId, hasCommittedAt] = [decoder.hasValue(idPath), decoder.hasValue(committedAtPath)];
    if (!hasId && !hasCommittedAt) {
        return null;
    }
    if (hasId !== hasCommittedAt) {
        decoder.invariant(
            hasId ? committedAtPath : idPath,
            'incomplete-build',
            'A build states both its commit id and its commit time, or neither.'
        );
        return null;
    }
    const id = decoder.nonEmptyString(idPath);
    if (id.length > 0 && !FULL_COMMIT_ID.test(id)) {
        decoder.sourceIssue(idPath, 'invalid-commit-id', 'Value must be a full lower-case hexadecimal commit id.');
    }
    return { id, committedAtEpochMs: decoder.integer(committedAtPath, 0) };
}
