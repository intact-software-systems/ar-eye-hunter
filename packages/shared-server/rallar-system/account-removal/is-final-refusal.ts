import type { AppInboxFailure } from '../app-inbox/app-inbox-failure.ts';

/** Whether the refusal is the command's final answer: a repeat of it would be refused the same way. */
export function isFinalRefusal(failure: AppInboxFailure): boolean {
    return failure.retry === null && failure.status >= 400 && failure.status < 500;
}
