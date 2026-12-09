import { expect, it, vi } from 'vitest';

import { createRallarFacade } from '@shared-web/browser/composition/create-rallar-facade.ts';
import type { RallarLifecycleParticipant } from '@shared-web/browser/session/rallar-lifecycle-coordinator.ts';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';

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

// The browser RTC runtime holds its durable lane until this participant has watched the resumed sends.
it('watches the resumed sends of each connect the product facade attaches', async () => {
    createRallarFacade();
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
