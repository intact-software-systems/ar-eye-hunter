import type { CommandOptions } from '@shared/cache/Command.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { ApiHttpError } from './http-error.ts';

export const shouldRetryApiMutation: NonNullable<CommandOptions<void>['shouldRetry']> = (error) =>
    !isDefinitiveApiMutationFailure(toError(error));

/** A terminal mutation outcome allows a new intent; transport ambiguity must retain the original request ID. */
export function isDefinitiveApiMutationFailure(error: Error): boolean {
    return error instanceof ApiHttpError && (error.mutationFailure?.retry?.kind === 'exhausted' ||
        (error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429));
}
