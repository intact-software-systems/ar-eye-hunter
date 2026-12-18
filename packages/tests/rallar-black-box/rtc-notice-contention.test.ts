import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

it.skipIf(!process.env.RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID)(
    'reserving the remaining slot defers cluster publication until the competing transaction releases it',
    () => {
        const result = execFileSync('bun', [resolve('packages/tests/rallar-black-box/run-rtc-notice-contention.ts')], {
            encoding: 'utf8',
            timeout: 15000,
            stdio: ['ignore', 'pipe', 'pipe']
        });
        const arms = JSON.parse(result);
        expect(arms.map((arm: { reserved: boolean; }) => arm.reserved)).toEqual([false, true, true, false]);
        for (const arm of arms) {
            expect(arm.received).toEqual(['0', '1', '2', '3']);
            expect(arm.rounds).toHaveLength(4);
            for (const round of arm.rounds) {
                expect(round.readSendMinusReleaseMs).toBeLessThan(0);
                if (arm.reserved) {
                    expect(round.noticeSendMinusReleaseMs).toBeGreaterThanOrEqual(0);
                }
                else {
                    expect(round.noticeSendMinusReleaseMs).toBeLessThan(0);
                }
                expect(round.readReserved).toBe(arm.reserved);
                expect(round.readPreSendMs).toBeGreaterThanOrEqual(0);
                expect(round.noticePreSendMs).toBeGreaterThanOrEqual(0);
            }
        }
    },
    20000
);
