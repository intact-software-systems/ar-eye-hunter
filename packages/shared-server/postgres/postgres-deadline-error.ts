/** Unknown means COMMIT may have reached PostgreSQL. Reconcile durable state before retrying. */
export class PostgresDeadlineError extends Error {
    override readonly name = 'PostgresDeadlineError';

    readonly outcome: 'aborted' | 'unknown';

    constructor(outcome: 'aborted' | 'unknown') {
        super('PostgreSQL operation deadline exceeded');
        this.outcome = outcome;
    }
}
