import { validatePlatformBuild, type PlatformBuild } from '@shared/api/api-config.ts';
import type { ApiV1ConfigurationValueDecoder } from './decode-api-v1-configuration-values.ts';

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
    const build = { id: decoder.nonEmptyString(idPath), committedAtEpochMs: decoder.integer(committedAtPath, 0) };
    for (const issue of validatePlatformBuild(build)) {
        const path = `publicApi.build.${issue.path}`;
        // A value the decoder already refused stands as its own issue.
        if (decoder.isValid(path)) {
            decoder.sourceIssue(path, issue.code, issue.message);
        }
    }
    return build;
}
