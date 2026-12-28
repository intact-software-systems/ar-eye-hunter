import type { ApiMutationFailure } from '@shared/api/mutation/api-mutation-failure.ts';

/** The body the API answers a mutation with when a policy denies it. */
export function createApiMutationDenial(code: string, status: number): ApiMutationFailure {
    return {
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code,
        status,
        message: 'Denied.',
        issues: null,
        denial: { code, message: 'Denied.', details: null },
        retry: null
    };
}
