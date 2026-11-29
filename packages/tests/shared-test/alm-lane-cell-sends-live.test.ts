import { describe, expect, it } from 'vitest';

import {
    computeAlmLaneCellSendsLiveMs,
    type AlmLaneCellRoleRun
} from '@shared-test/rallar-bb-test/conformance/alm/lane/compute-alm-lane-cell-sends-live-ms.ts';
import type { ControlResultEnvelope } from '@shared-test/rallar-bb-test/control-protocol.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestResult
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

/** The browser's lifetime for a send that states none. */
const DEFAULT_LIFETIME_MS = 30_000;
const RELAYED_LIFETIME_MS = 114_000;

function toSend(commandId: string, ttlMs?: number): RallarBlackBoxTestCommand {
    return {
        kind: 'messages.send',
        commandId,
        carrier: 'rtc',
        typeId: 'alm.conformance',
        payload: { commandId },
        timeoutMs: 10_000,
        ...(ttlMs === undefined ? {} : { ttlMs })
    };
}

function toWait(commandId: string): RallarBlackBoxTestCommand {
    return { kind: 'wait', commandId, match: { topic: 'alm.cue' }, timeoutMs: 30_000 };
}

function toRecipe(recipeId: string, commands: readonly RallarBlackBoxTestCommand[]): RallarBlackBoxTestRecipe {
    return { schemaVersion: 1, recipeId, commands };
}

/** Each recorded command ended at the epoch given beside it; the last one may have failed. */
function toRoleRun(
    recipe: RallarBlackBoxTestRecipe,
    endedAt: readonly (readonly [string, number])[]
): AlmLaneCellRoleRun {
    const results = endedAt.map(([commandId, endedAtEpochMs]): RallarBlackBoxTestResult => ({
        commandId,
        kind: recipe.commands.find((command) => command.commandId === commandId)?.kind ?? 'wait',
        status: 'ok',
        ok: true,
        startedAtEpochMs: endedAtEpochMs - 100,
        endedAtEpochMs,
        durationMs: 100
    }));
    return { recipe, result: toEnvelope(recipe, results) };
}

/** A recorded result may also hold an entry that is not a result, as a compacted one does. */
function toEnvelope(
    recipe: RallarBlackBoxTestRecipe,
    results: readonly (RallarBlackBoxTestResult | Readonly<{ commandId: string; }>)[]
): ControlResultEnvelope {
    return {
        kind: 'result',
        protocolVersion: 1,
        runId: 'run',
        agentId: 'agent',
        commandId: `${recipe.recipeId}-run`,
        ok: false,
        result: {
            commandId: `${recipe.recipeId}-run`,
            kind: 'recipe.run',
            status: 'failed',
            ok: false,
            startedAtEpochMs: 0,
            endedAtEpochMs: 80_000,
            durationMs: 80_000,
            value: { recipeId: recipe.recipeId, results }
        }
    };
}

describe('computeAlmLaneCellSendsLiveMs', () => {
    const origin = toRecipe('origin', [
        toSend('send-1', RELAYED_LIFETIME_MS),
        toWait('entered'),
        toSend('send-2', RELAYED_LIFETIME_MS),
        toWait('observe-acknowledged-2'),
        toSend('read-cue')
    ]);

    it('lasts until the latest send expires: its lifetime from the end of the command that sent it', () => {
        const failedAtObserve = toRoleRun(origin, [
            ['send-1', 1_000],
            ['entered', 5_000],
            ['send-2', 10_000],
            ['observe-acknowledged-2', 70_000]
        ]);

        expect(computeAlmLaneCellSendsLiveMs({ roleRuns: [failedAtObserve], nowEpochMs: 72_000 }))
            .toBe(10_000 + RELAYED_LIFETIME_MS - 72_000);
    });

    it('gives a send that states no lifetime the browser\'s 30 s', () => {
        const ranToTheEnd = toRoleRun(origin, [
            ['send-1', 1_000],
            ['entered', 2_000],
            ['send-2', 3_000],
            ['observe-acknowledged-2', 4_000],
            ['read-cue', 150_000]
        ]);

        expect(computeAlmLaneCellSendsLiveMs({ roleRuns: [ranToTheEnd], nowEpochMs: 160_000 }))
            .toBe(150_000 + DEFAULT_LIFETIME_MS - 160_000);
    });

    it('counts a send in a loop or a parallel group from the end of the command that holds it', () => {
        const nested = toRecipe('nested', [
            { kind: 'loop', commandId: 'paced', count: 3, commands: [toSend('paced-send', 40_000)] },
            {
                kind: 'parallel',
                commandId: 'both',
                groups: [{ commands: [toWait('quiet')] }, { commands: [toSend('parallel-send', 50_000)] }]
            }
        ]);

        expect(computeAlmLaneCellSendsLiveMs({
            roleRuns: [toRoleRun(nested, [['paced', 20_000]])],
            nowEpochMs: 30_000
        })).toBe(20_000 + 40_000 - 30_000);
        expect(computeAlmLaneCellSendsLiveMs({
            roleRuns: [toRoleRun(nested, [['paced', 20_000], ['both', 25_000]])],
            nowEpochMs: 30_000
        })).toBe(25_000 + 50_000 - 30_000);
    });

    it('takes the latest expiry over every role, and nothing from a send the recipe never reached', () => {
        const stoppedBeforeItsSend = toRoleRun(toRecipe('member', [toWait('start'), toSend('late', 300_000)]), [
            ['start', 9_000]
        ]);
        const sentEarly = toRoleRun(origin, [['send-1', 1_000], ['entered', 60_000]]);

        expect(computeAlmLaneCellSendsLiveMs({ roleRuns: [stoppedBeforeItsSend, sentEarly], nowEpochMs: 61_000 }))
            .toBe(1_000 + RELAYED_LIFETIME_MS - 61_000);
    });

    it('leaves nothing to wait for once every send expired, or for a root that never started', () => {
        const sentLongAgo = toRoleRun(origin, [['send-1', 1_000], ['entered', 200_000]]);

        expect(computeAlmLaneCellSendsLiveMs({ roleRuns: [sentLongAgo], nowEpochMs: 201_000 })).toBe(0);
        expect(computeAlmLaneCellSendsLiveMs({ roleRuns: [{ recipe: origin, result: undefined }], nowEpochMs: 1_000 }))
            .toBe(0);
    });

    it('reads a result that is not the recipe\'s commands from the first as every send sent now', () => {
        const segment = toRoleRun(origin, [['send-2', 10_000]]);
        const unreadable = { recipe: origin, result: toEnvelope(origin, [{ commandId: 'send-1' }]) };

        expect(computeAlmLaneCellSendsLiveMs({ roleRuns: [segment], nowEpochMs: 12_000 })).toBe(RELAYED_LIFETIME_MS);
        expect(computeAlmLaneCellSendsLiveMs({ roleRuns: [unreadable], nowEpochMs: 12_000 })).toBe(RELAYED_LIFETIME_MS);
    });
});
