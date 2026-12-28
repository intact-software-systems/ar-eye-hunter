import type { ALOutboundRecipientWait } from './compute-al-outbound-recipient-waits.ts';

/** The budget of a timer that retries one send: its window, how many attempts it may charge, and how many it has. */
export interface ALOutboundAttemptBudget {
    readonly timeoutMs: number;
    readonly maxAttempts: number;
    readonly attempts: number;
}

export type ALOutboundAttemptDeadline =
    | Readonly<{ kind: 'exhausted'; }>
    | Readonly<{ kind: 'wait' | 'retry'; next: Readonly<{ attempts: number; deadlineAtMs: number; }>; }>;

/**
 * What a deadline of a timer that retries a send does. An attempt whose copy is still queued for its carrier charges
 * nothing and waits a whole timeout more: no frame left, so nothing went unanswered. One whose copy left and drew no
 * answer is charged and retried, until the budget is spent.
 */
export function computeALOutboundAttemptDeadline(input: {
    readonly budget: ALOutboundAttemptBudget;
    readonly held: boolean;
    readonly nowMs: number;
}): ALOutboundAttemptDeadline {
    const { budget, nowMs } = input;
    if (input.held) {
        return { kind: 'wait', next: { attempts: budget.attempts, deadlineAtMs: nowMs + budget.timeoutMs } };
    }
    if (budget.attempts >= budget.maxAttempts) {
        return { kind: 'exhausted' };
    }
    return { kind: 'retry', next: { attempts: budget.attempts + 1, deadlineAtMs: nowMs + budget.timeoutMs } };
}

/**
 * What a receipt's deadline does when each copy says whom it serves. A recipient's wait runs from when its newest copy
 * left, so one whose copy is still queued has none to run out. A deadline at which no wait ran out charges nothing; one at
 * which one did is charged and retried, and spends the message only once every recipient's wait ran out.
 */
export function computeALOutboundRecipientDeadline(input: {
    readonly budget: ALOutboundAttemptBudget;
    /** Of every recipient the receipt still owes. */
    readonly waits: readonly ALOutboundRecipientWait[];
    readonly nowMs: number;
}): ALOutboundAttemptDeadline {
    const { budget, waits, nowMs } = input;
    const openUntilMs = waits.flatMap((wait) =>
        wait.kind === 'queued'
            ? [nowMs + budget.timeoutMs]
            : wait.kind === 'left' && wait.leftAtMs + budget.timeoutMs > nowMs
            ? [wait.leftAtMs + budget.timeoutMs]
            : []
    );
    const isEveryWaitOpen = openUntilMs.length === waits.length;
    const isRetryLeft = budget.attempts < budget.maxAttempts;
    const held = openUntilMs.length > 0 && (isEveryWaitOpen || !isRetryLeft);
    return held
        ? {
            kind: 'wait',
            next: { attempts: budget.attempts, deadlineAtMs: Math.min(nowMs + budget.timeoutMs, ...openUntilMs) }
        }
        : computeALOutboundAttemptDeadline({ budget, held, nowMs });
}
