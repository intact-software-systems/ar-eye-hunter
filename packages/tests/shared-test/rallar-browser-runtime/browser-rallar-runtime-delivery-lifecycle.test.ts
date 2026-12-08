import { expect, it, vi } from 'vitest';

import { createBlackBoxBrowserRallarRuntimeDependency } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/browser-rallar-runtime-composition.ts';
import { BlackBoxRallarOrderedTrackRate } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-ordered-track-rate.ts';
import { BlackBoxRallarPublicationLimits } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-publication-limits.ts';
import { BlackBoxRallarVolatileLimits } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-volatile-limits.ts';
import type { RegisterBrowserDeliveryLifecycleInput } from '@shared-web/browser/composition/browser-lifecycle-composition.ts';

import { installFakeBroadcastChannelPerTest } from '../../shared-web/data/rallar-data-test-runtime.ts';

const registered = vi.hoisted(() => ({ deliveries: [] as RegisterBrowserDeliveryLifecycleInput[] }));

vi.mock('@shared-web/browser/composition/browser-lifecycle-composition.ts', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@shared-web/browser/composition/browser-lifecycle-composition.ts')>();
    return {
        ...actual,
        registerBrowserDeliveryLifecycle: (input: RegisterBrowserDeliveryLifecycleInput) => {
            registered.deliveries.push(input);
            actual.registerBrowserDeliveryLifecycle(input);
        }
    };
});

installFakeBroadcastChannelPerTest();

it('registers the delivery lifecycle the product facade registers, so a lane page meets a replaced connection and a resumed send as an app page does', () => {
    createBlackBoxBrowserRallarRuntimeDependency({
        readVolatileSessionLimits: new BlackBoxRallarVolatileLimits().get,
        readPublicationStageLimits: new BlackBoxRallarPublicationLimits().get,
        readOrderedTrackRateLimits: new BlackBoxRallarOrderedTrackRate().get
    });

    expect(registered.deliveries).toHaveLength(1);
    expect(typeof registered.deliveries[0]!.resumedSends.watchResumedSends).toBe('function');
});
