import { decodeSessionRouteNotice } from '@shared-server/rallar-system/websocket/session-route/session-route-notice.ts';
import postgres from 'postgres';

import { API_V1_SESSION_ROUTE_CHANNEL } from '../../../../../apps/api-v1/src/db/create-postgres-session-route-notice-transport.ts';

interface LoggedClaim {
    readonly sessionId: string;
    readonly heardAtEpochMs: number;
}

/**
 * Every claim the API processes publish, heard on their own channel. A process repeats a session's claim, at most
 * 16 s apart, for as long as it awaits another process, so the claims' end shows from outside that the session's route
 * is no longer uncertain. A message is written while it still is, so one that arrives shows nothing about it.
 */
export class SessionRouteClaimLog {
    readonly #sql: ReturnType<typeof postgres>;
    readonly #claims: LoggedClaim[] = [];

    private constructor(databaseUrl: string) {
        this.#sql = postgres(databaseUrl, { max: 1 });
    }

    static async open(databaseUrl: string): Promise<SessionRouteClaimLog> {
        const log = new SessionRouteClaimLog(databaseUrl);
        await log.#sql.listen(API_V1_SESSION_ROUTE_CHANNEL, (payload) => log.#record(payload));
        return log;
    }

    /** When each claim for the session was heard, in order. */
    getClaimTimesEpochMs(sessionId: string): readonly number[] {
        return this.#claims.filter((claim) => claim.sessionId === sessionId).map((claim) => claim.heardAtEpochMs);
    }

    async close(): Promise<void> {
        await this.#sql.end();
    }

    #record(payload: string): void {
        const notice = decodeSessionRouteNotice(JSON.parse(payload), API_V1_SESSION_ROUTE_CHANNEL);
        if (notice?.kind === 'session-route-claim') {
            this.#claims.push({ sessionId: notice.sessionId, heardAtEpochMs: Date.now() });
        }
    }
}
