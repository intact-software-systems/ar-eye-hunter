import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    announceAlmLaneProcessor,
    announceAlmLaneTimeToCell
} from '../../../tests/playwright/rallar-black-box/announce-alm-lane-runner-speed.ts';

const LANE = 'rtc-full family=three-agent';

describe('the lane\'s runner speed lines', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('names the processor and how many there are', () => {
        const lines = recordPrintedLines();
        announceAlmLaneProcessor(LANE, [{ model: 'AMD EPYC 7763 64-Core Processor ' }, { model: 'AMD EPYC 7763' }]);
        expect(lines).toEqual([
            'ALM lane runner rtc-full family=three-agent: processor="AMD EPYC 7763 64-Core Processor" count=2'
        ]);
    });

    it('says so where the machine names no processor', () => {
        const lines = recordPrintedLines();
        announceAlmLaneProcessor(LANE, []);
        expect(lines).toEqual(['ALM lane runner rtc-full family=three-agent: processor="not named" count=0']);
    });

    it('states the time from the lane\'s start to receipted-relay-path, and to no other cell', () => {
        const lines = recordPrintedLines();
        for (const scenarioKey of ['granted-rtc-list-lane-roles', 'receipted-relay-path', 'relayed-gap-renewal']) {
            announceAlmLaneTimeToCell({ lane: LANE, scenarioKey, startedAtEpochMs: 1_000, nowEpochMs: 613_449 });
        }
        expect(lines).toEqual([
            'ALM lane runner rtc-full family=three-agent: receipted-relay-path reached after 612.4 s'
        ]);
    });
});

function recordPrintedLines(): string[] {
    const lines: string[] = [];
    vi.spyOn(console, 'info').mockImplementation((line: string) => {
        lines.push(line);
    });
    return lines;
}
