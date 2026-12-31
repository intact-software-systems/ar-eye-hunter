import postgres from 'postgres';

import { isPostgresError } from '@shared-server/postgres/postgres-failure.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

interface PostgresReachabilityDependencies {
    readonly connectionUrl: string;
    readonly timers: Timers;
}

/** Bounds the whole question, the connection included. */
const ANSWER_LIMIT_MS = 5_000;

/** The driver repeats a connection refused at the connection limit until this long has passed, and then reports it. */
const CONNECT_TIMEOUT_SECONDS = 4;
const RECONNECT_DELAY_SECONDS = 0.5;

/**
 * Whether the database answers at all: a refusal, such as at its connection limit, is an answer too. Each question has
 * a connection of its own, since one that lost its packets stays silent for up to a minute after the network is back.
 */
export class PostgresReachability {
    readonly #dependencies: PostgresReachabilityDependencies;
    readonly #abandonQuestions = new Set<() => void>();
    #closed = false;

    constructor(dependencies: PostgresReachabilityDependencies) {
        this.#dependencies = dependencies;
    }

    /** Never rejects, and settles within the answer limit, or at `close` with false. */
    async isReachable(): Promise<boolean> {
        if (this.#closed) {
            return false;
        }
        const abandoned = Promise.withResolvers<boolean>();
        const abandon = (): void => abandoned.resolve(false);
        this.#abandonQuestions.add(abandon);
        const cancelLimit = this.#dependencies.timers.schedule(abandon, ANSWER_LIMIT_MS);
        const connection = postgres(this.#dependencies.connectionUrl, {
            max: 1,
            connect_timeout: CONNECT_TIMEOUT_SECONDS,
            backoff: () => RECONNECT_DELAY_SECONDS
        });
        const isReachable = await Promise.race([isAnswered(connection`select 1`), abandoned.promise]);
        cancelLimit();
        this.#abandonQuestions.delete(abandon);
        // Not awaited: the answer is known, and a zero timeout destroys the connection whatever it still waits for.
        void connection.end({ timeout: 0 });
        return isReachable;
    }

    close(): void {
        this.#closed = true;
        this.#abandonQuestions.forEach((abandon) => abandon());
    }
}

async function isAnswered<Answer>(question: PromiseLike<Answer>): Promise<boolean> {
    try {
        await question;
        return true;
    }
    catch (error) {
        return isPostgresError(toError(error));
    }
}
