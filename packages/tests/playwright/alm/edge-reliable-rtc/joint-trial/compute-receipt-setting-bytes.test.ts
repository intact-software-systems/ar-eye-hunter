import { describe, expect, it } from 'vitest';

import type { EdgeTrialArm } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { computeAloneFigures } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/compute-alone-figures.ts';
import { computeJointTrialFigures } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/compute-joint-trial-figures.ts';
import { computeReceiptSettingBytes } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/compute-receipt-setting-bytes.ts';
import { createTrialParticipant, createTrialRun, createTrialSend, TRIAL_SENT_AT_MS } from '../edge-trial-run-fixture.ts';

const { input: INPUT } = createTrialRun([]);

function toInput(arm: EdgeTrialArm, todayReceipt = { timeoutMs: 2_000, maxAttempts: 8 }) {
    return { ...INPUT, arm, repair: { ...INPUT.repair, todayReceipt } };
}

describe('the bytes of the trial\'s receipt setting in each data copy', () => {
    it('are those of its words in the message under today\'s ways, and none where no copy carries them', () => {
        expect(computeReceiptSettingBytes(toInput('today'))).toBe(108);
        expect(computeReceiptSettingBytes(toInput('edge-delivery', { timeoutMs: 2_750, maxAttempts: 5 }))).toBe(0);
        expect(computeReceiptSettingBytes({ ...INPUT, arm: 'today-fallback' })).toBe(0);
    });

    it('are taken off beside the figures as measured, from data copies alone', () => {
        const sentFrames = { 'edge.trial.data.v1': { frames: 2, bytes: 4_000 }, 'al.control.ack.v3': { frames: 1, bytes: 1_000 } };
        const run = {
            ...createTrialRun([
                createTrialParticipant('a', { sends: [createTrialSend({ audience: ['b'] })], sentFrames }),
                createTrialParticipant('b', { receipts: [{ key: 'a-1', atMs: TRIAL_SENT_AT_MS + 100, way: 'rtc' }] })
            ]),
            input: toInput('today')
        };

        expect(computeJointTrialFigures(run, undefined).figures.busiestPage)
            .toMatchObject({ bytesPerMessage: 5_000, bytesPerMessageWithoutSetting: 4_784 });
        expect(computeAloneFigures(run, undefined)).toMatchObject({ rtcBytesPerDelivery: 5_000, rtcBytesPerDeliveryWithoutSetting: 4_784 });
    });
});
