import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { initialiseBrowserCacheRepositories } from '@shared-web/browser/state-cache/initialise-browser-cache-repositories.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { defaultRepositoryManager } from '@shared/cache/defaultRepositoryManager.ts';
import {
    findAcceptedOverlayById,
    findPlannedOverlayById,
    readableLayoutTransitionsCache,
    setCurrentAcceptedServerOverlayById,
    setCurrentPlannedServerOverlayById
} from '@shared/repository/overlays-repository.ts';

const roomRef = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1',
    groupId: 'room-1'
};

/** Far from the device clock below, so a time read from the wrong clock shows. */
const SERVER_NOW_EPOCH_MS = 500_000;

describe('browser cache overlay retention', () => {
    beforeEach(async () => {
        await defaultRepositoryManager.clear();
        vi.useFakeTimers();
        vi.setSystemTime(1_000);
        initialiseBrowserCacheRepositories(() => SERVER_NOW_EPOCH_MS);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('retains the accepted layout for the connection lifecycle while planned work expires', () => {
        const overlay = createOverlay();
        setCurrentAcceptedServerOverlayById(overlay.overlayId, overlay);
        setCurrentPlannedServerOverlayById(overlay.overlayId, overlay);

        vi.setSystemTime(61_001);

        expect(findAcceptedOverlayById(overlay.overlayId)).toEqual(overlay);
        expect(findPlannedOverlayById(overlay.overlayId)).toBeUndefined();
    });

    it('dates a replaced layout by the clock its overlap is judged by, not by the device clock', () => {
        const replaced = createOverlay();
        setCurrentAcceptedServerOverlayById(replaced.overlayId, replaced);
        setCurrentAcceptedServerOverlayById(replaced.overlayId, { ...replaced, overlayVersion: 2, nextHopSessionIds: ['peer-b'] });

        expect(readableLayoutTransitionsCache().read(replaced.overlayId)).toEqual([
            expect.objectContaining({ replaced, replacedAtEpochMs: SERVER_NOW_EPOCH_MS })
        ]);
    });
});

function createOverlay(): OverlayInfo {
    return {
        sourceGroupStateCausalRevision: {
            groupRevision: 1,
            presenceRevision: 1
        },
        provenance: 'server',
        state: 'active',
        overlayId: toScopedOverlayId(roomRef),
        groupRef: roomRef,
        topology: 'tree',
        name: roomRef.groupId,
        createdByClientId: 'server',
        createdAtEpochMs: 1,
        nextHopSessionIds: ['peer-a'],
        nextHopsBySessionId: undefined,
        degreeLimit: 2,
        overlayVersion: 1,
        updatedAtEpochMs: 1
    };
}
