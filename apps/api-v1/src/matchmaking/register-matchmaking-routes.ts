import type { Hono } from 'hono';

import type { RoomGuestSessionInput } from '@shared-server/http/room-guest-request.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type { MatchmakingReader } from '@shared-server/rallar-system/matchmaking/matchmaking-reader.ts';
import type { MatchmakingService } from '@shared-server/rallar-system/matchmaking/matchmaking-service.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { RateLimiterPolicy } from '@shared/resilience/rate-limiter.ts';

import { changeMatchmaking } from './change-matchmaking.ts';
import { readMatchmaking } from './read-matchmaking.ts';

export interface EventMatchRoutes extends Pick<RoomGuestSessionInput, 'readSnapshot' | 'nowEpochMs'> {
    readonly scopes: readonly StateScope[];
    readonly service: Pick<MatchmakingService, 'readEventMatch'>;
    readonly viewQuota: RateLimiterPolicy;
}

export interface MatchmakingRouteDependencies {
    readonly reader: Pick<MatchmakingReader, 'read'>;
    readonly mutation: Pick<MatchmakingService['mutate'], 'submit'>;
    readonly mutationQuota: RateLimiterPolicy;
    readonly gatherings?: EventMatchRoutes;
    requireSession(request: { header(name: string): string | undefined; }): Promise<IssuedAuthSession>;
}

export function registerMatchmakingRoutes(app: Hono, dependencies: MatchmakingRouteDependencies): void {
    const path = '/api/matchmaking/apps/:applicationId/workspaces/:workspaceId';
    app.get(path, (context) => readMatchmaking(context, dependencies));
    app.post(path + '/requests/:requestId', (context) => changeMatchmaking(context, dependencies));
    const gatherings = path + '/gatherings/:groupId';
    app.get(gatherings, (context) => readMatchmaking(context, dependencies));
    app.post(gatherings + '/requests/:requestId', (context) => changeMatchmaking(context, dependencies));
}
