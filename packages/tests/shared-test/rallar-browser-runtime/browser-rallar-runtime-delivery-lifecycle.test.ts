import { afterEach, expect, it, vi } from 'vitest';

import { createBlackBoxBrowserRallarRuntimeDependency } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/browser-rallar-runtime-composition.ts';
import { BlackBoxRallarOrderedTrackRate } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-ordered-track-rate.ts';
import { BlackBoxRallarPublicationLimits } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-publication-limits.ts';
import { BlackBoxRallarVolatileLimits } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-volatile-limits.ts';
import { RoomStateStore } from '@shared-web/browser/rooms/room-state-store.ts';
import type { RallarLifecycleParticipant } from '@shared-web/browser/session/rallar-lifecycle-coordinator.ts';

import { createDefaultApiMiddlewareTestDouble } from '../../shared-web/api-middleware-test-double.ts';
import { installFakeBroadcastChannelPerTest } from '../../shared-web/data/rallar-data-test-runtime.ts';

const registered = vi.hoisted(() => ({ participants: new Map<string, RallarLifecycleParticipant>() }));

vi.mock('@shared-web/browser/session/rallar-lifecycle-coordinator.ts', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@shared-web/browser/session/rallar-lifecycle-coordinator.ts')>();
    return {
        ...actual,
        createRallarLifecycleCoordinator: () => {
            const coordinator = actual.createRallarLifecycleCoordinator();
            return {
                ...coordinator,
                register: (participant: RallarLifecycleParticipant) => {
                    registered.participants.set(participant.id, participant);
                    coordinator.register(participant);
                }
            };
        }
    };
});

installFakeBroadcastChannelPerTest();

afterEach(() => vi.unstubAllGlobals());

function createLanePage(): void {
    registered.participants.clear();
    createBlackBoxBrowserRallarRuntimeDependency({
        readVolatileSessionLimits: new BlackBoxRallarVolatileLimits().get,
        readPublicationStageLimits: new BlackBoxRallarPublicationLimits().get,
        readOrderedTrackRateLimits: new BlackBoxRallarOrderedTrackRate().get
    });
}

it('watches the resumed sends of each connect a lane page attaches, as an app page does', async () => {
    createLanePage();
    const listings: string[] = [];
    const context = createDefaultApiMiddlewareTestDouble({
        middleware: {
            rtcRxStreamer: {
                watchResumedFallbacks: async (watch) => {
                    listings.push('listed');
                    watch([]);
                }
            }
        }
    });

    registered.participants.get('resumed-fallback-sends')?.attach?.(context);

    await vi.waitFor(() => expect(listings).toEqual(['listed']));
    expect(registered.participants.has('replaced-connection-deliveries')).toBe(true);
});

it('tells the rooms of a lane page that it disconnected, so its next join leaves no room it is out of', () => {
    vi.stubGlobal('localStorage', { getItem: () => null });
    const departEveryRoom = vi.spyOn(RoomStateStore.prototype, 'departEveryRoom');
    createLanePage();

    registered.participants.forEach((participant) => participant.disconnectRequested?.());

    expect(departEveryRoom).toHaveBeenCalledOnce();
});
