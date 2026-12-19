import { describe, expect, it } from 'vitest';

import { validateRallarBlackBoxTestCommand } from '@shared-test/rallar-bb-test/control/validate-rallar-black-box-test-command.ts';
import type {
    RallarBlackBoxTestRuntime,
    RallarBlackBoxTestWaitCommand
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';
import { RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA } from '@shared-test/rallar-bb-test/schema.ts';
import { validateJsonSchema } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';

const TOPIC = 'rallar.browser.messages.ordering_track_break';

function toCountWait(count: RallarBlackBoxTestWaitCommand['count'], timeoutMs = 0): RallarBlackBoxTestWaitCommand {
    return {
        kind: 'wait',
        commandId: 'told',
        timeoutMs,
        match: { kind: 'diagnostic', topic: TOPIC, payloadFields: { 'data.orderingKey': 'track-a' } },
        count
    };
}

function recordTold(runtime: RallarBlackBoxTestRuntime, orderingKey: string): void {
    runtime.recordEvent({ kind: 'diagnostic', topic: TOPIC, payload: { data: { orderingKey, fromSeq: 2, throughSeq: 2 } } });
}

async function runCounted(count: RallarBlackBoxTestWaitCommand['count'], toldKeys: readonly string[]) {
    const runtime = createDefaultRallarBlackBoxTestRuntime();
    toldKeys.forEach((key) => recordTold(runtime, key));
    return await runtime.run(toCountWait(count));
}

describe('a wait that counts its matching events', () => {
    it('passes when the matching events number exactly the count, and names the number', async () => {
        const result = await runCounted(1, ['track-a', 'track-b']);

        expect(result.status).toBe('ok');
        expect(result.value).toMatchObject({ matched: true, count: 1 });
    });

    it('fails two identical events against a count of one, which a plain wait cannot tell from one', async () => {
        const result = await runCounted(1, ['track-a', 'track-a']);

        expect(result.status).toBe('failed');
        expect(result.value).toMatchObject({ matched: false, count: 2 });
        expect(result.error?.code).toBe('RALLAR_BLACK_BOX_WAIT_COUNT_MISMATCHED');
    });

    it('takes a count of zero as no match, and a range with either end', async () => {
        expect((await runCounted(0, ['track-b'])).status).toBe('ok');
        expect((await runCounted(0, ['track-a'])).status).toBe('failed');
        expect((await runCounted({ min: 1, max: 2 }, ['track-a', 'track-a'])).status).toBe('ok');
        expect((await runCounted({ min: 1, max: 2 }, ['track-a', 'track-a', 'track-a'])).status).toBe('failed');
        expect((await runCounted({ min: 2 }, ['track-a'])).status).toBe('failed');
    });

    it('holds its whole window and counts an event that arrives inside it', async () => {
        const runtime = createDefaultRallarBlackBoxTestRuntime();
        recordTold(runtime, 'track-a');
        const pending = runtime.run(toCountWait(1, 40));
        setTimeout(() => recordTold(runtime, 'track-a'), 5);

        const result = await pending;

        expect(result.status).toBe('failed');
        expect(result.value).toMatchObject({ count: 2 });
    });

    it('accepts the count forms the WS and RTC waits accept, and refuses a count beside absent', () => {
        for (const count of [0, 3, { min: 1 }, { max: 2 }, { min: 1, max: 2 }]) {
            const command = toCountWait(count);
            expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA, command).ok, JSON.stringify(count)).toBe(true);
            expect(validateRallarBlackBoxTestCommand(command), JSON.stringify(count)).toEqual({ ok: true });
        }
        for (const count of [-1, 1.5, {}, { min: 3, max: 1 }, '1']) {
            const command = { ...toCountWait(1), count } as unknown as RallarBlackBoxTestWaitCommand;
            expect(validateRallarBlackBoxTestCommand(command).ok, JSON.stringify(count)).toBe(false);
        }
        const absentCount = { ...toCountWait(1), absent: true } as const;
        expect(validateRallarBlackBoxTestCommand(absentCount).ok).toBe(false);
        expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA, absentCount).ok).toBe(false);
    });
});
