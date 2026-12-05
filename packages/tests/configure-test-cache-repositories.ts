import { configureSharedGraphRepositories } from '@shared-graph/repository/configure-shared-graph-repositories.ts';
import { configureClientCoMemberViewRepository } from '@shared-web/browser/state-cache/client-co-member-views-repository.ts';
import { defaultRepositoryManager } from '@shared/cache/defaultRepositoryManager.ts';
import type { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import { configureSharedStateRepositories } from '@shared/repository/configure-shared-state-repositories.ts';
import { configureOverlayRepositories } from '@shared/repository/overlays-repository.ts';
import { configureRttRepository } from '@shared/repository/rtt-repository.ts';

const MINUTE_MS = 60_000;

export function configureTestCacheRepositories(
    manager: RepositoryManager = defaultRepositoryManager,
    nowEpochMs: () => number = Date.now
): void {
    configureSharedStateRepositories(
        {
            clientSnapshots: { ttlMs: MINUTE_MS },
            groupSnapshots: { ttlMs: MINUTE_MS }
        },
        manager
    );
    configureClientCoMemberViewRepository({ ttlMs: MINUTE_MS }, manager);

    configureOverlayRepositories(
        {
            plannedOverlays: { ttlMs: MINUTE_MS },
            acceptedOverlays: { ttlMs: MINUTE_MS },
            nowEpochMs
        },
        manager
    );
    configureRttRepository({ ttlMs: MINUTE_MS }, manager);

    configureSharedGraphRepositories(
        {
            graphs: { ttlMs: MINUTE_MS },
            vivaldi: { ttlMs: MINUTE_MS }
        },
        manager
    );
}
