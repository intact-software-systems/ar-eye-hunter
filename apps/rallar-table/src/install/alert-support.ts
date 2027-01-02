export interface AlertSupport {
    readonly question: string;
    readonly answer: string;
}

/**
 * What a page asks the active worker before it offers alerts. An earlier release can still be active, and it answers
 * only for the alerts that it can open.
 */
export const alertSupport = {
    court: { question: 'table:check-alert-support', answer: 'table:can-open-alert' },
    turn: { question: 'table:check-turn-alert-support', answer: 'table:can-open-turn-alert' }
} satisfies Record<string, AlertSupport>;
