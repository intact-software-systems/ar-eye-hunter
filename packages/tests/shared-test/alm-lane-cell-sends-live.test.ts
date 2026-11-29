import { describe, expect, it } from 'vitest';

import {
    computeAlmLaneCellSendsLiveMs,
    type AlmLaneCellRoleRun
} from '@shared-test/rallar-bb-test/conformance/alm/lane/compute-alm-lane-cell-sends-live-ms.ts';
import type { ControlResultEnvelope } from '@shared-test/rallar-bb-test/control-protocol.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestMessagesSendCommand,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestResult
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { BrowserRallarMessageSender } from '@shared-web/browser/messages/browser-rallar-message-sender.ts';

/** A `command` or `notification` channel's lifetime, a reply's, and the page's RTC lane entry's for a send without one. */
const DEFAULT_LIFETIME_MS = 30_000;
/** A `live` channel's lifetime. */
const LIVE_LIFETIME_MS = 1_000;
const RELAYED_LIFETIME_MS = 114_000;

/** How a root's recipe ended: at a failed command, at its deadline, or cancelled by the lane. */
type RootEnd = 'failed' | 'timed-out' | 'cancelled';

/** A recorded command: its id, the epoch it ended at, and whether it passed (absent: it did). */
type RecordedEntry = readonly [string, number] | readonly [string, number, 'not-ok'];

function toSend(
    commandId: string,
    delivery: Pick<RallarBlackBoxTestMessagesSendCommand, 'ttlMs' | 'purpose' | 'toPeer'> = {}
): RallarBlackBoxTestMessagesSendCommand {
    return {
        kind: 'messages.send',
        commandId,
        carrier: 'rtc',
        typeId: 'alm.conformance',
        payload: { commandId },
        timeoutMs: 10_000,
        ...delivery
    };
}

function toWait(commandId: string): RallarBlackBoxTestCommand {
    return { kind: 'wait', commandId, match: { topic: 'alm.cue' }, timeoutMs: 30_000 };
}

function toRecipe(recipeId: string, commands: readonly RallarBlackBoxTestCommand[]): RallarBlackBoxTestRecipe {
    return { schemaVersion: 1, recipeId, commands };
}

function toRoleRun(
    recipe: RallarBlackBoxTestRecipe,
    recorded: readonly RecordedEntry[],
    end: RootEnd = 'failed'
): AlmLaneCellRoleRun {
    const results = recorded.map(([commandId, endedAtEpochMs, notOk]): RallarBlackBoxTestResult => ({
        commandId,
        kind: recipe.commands.find((command) => command.commandId === commandId)?.kind ?? 'wait',
        status: notOk === undefined ? 'ok' : 'failed',
        ok: notOk === undefined,
        startedAtEpochMs: endedAtEpochMs - 100,
        endedAtEpochMs,
        durationMs: 100
    }));
    return { recipe, result: toEnvelope(recipe, results, end) };
}

/** A recorded result may also hold an entry that is not a result. */
function toEnvelope(
    recipe: RallarBlackBoxTestRecipe,
    results: readonly (RallarBlackBoxTestResult | Readonly<{ commandId: string; }>)[],
    end: RootEnd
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
            status: end === 'cancelled' ? 'cancelled' : 'failed',
            ok: false,
            startedAtEpochMs: 0,
            endedAtEpochMs: 80_000,
            durationMs: 80_000,
            value: {
                recipeId: recipe.recipeId,
                results,
                ...(end === 'timed-out' ? { timedOut: true } : {}),
                ...(end === 'cancelled' ? { cancelled: true } : {})
            }
        }
    };
}

describe('computeAlmLaneCellSendsLiveMs', () => {
    const origin = toRecipe('origin', [
        toSend('send-1', { ttlMs: RELAYED_LIFETIME_MS }),
        toWait('entered'),
        toSend('send-2', { ttlMs: RELAYED_LIFETIME_MS }),
        toWait('observe-acknowledged-2'),
        toSend('read-cue')
    ]);

    it('lasts until the latest send expires: its lifetime from the end of the command that sent it', () => {
        const failedAtObserve = toRoleRun(origin, [
            ['send-1', 1_000],
            ['entered', 5_000],
            ['send-2', 10_000],
            ['observe-acknowledged-2', 70_000, 'not-ok']
        ]);

        expect(computeAlmLaneCellSendsLiveMs({ roleRuns: [failedAtObserve], nowEpochMs: 72_000 }))
            .toBe(10_000 + RELAYED_LIFETIME_MS - 72_000);
    });

    it('gives a send that states no lifetime its channel purpose\'s: a peer\'s command, a notification, a live value', () => {
        const ranToTheEnd = toRoleRun(origin, [
            ['send-1', 1_000],
            ['entered', 2_000],
            ['send-2', 3_000],
            ['observe-acknowledged-2', 4_000],
            ['read-cue', 150_000]
        ]);
        const live = toRecipe('live', [toSend('live-send', { purpose: 'live' })]);
        const toPeer = toRecipe('to-peer', [toSend('peer-send', { toPeer: 'receiver' })]);

        expect(computeAlmLaneCellSendsLiveMs({ roleRuns: [ranToTheEnd], nowEpochMs: 160_000 }))
            .toBe(150_000 + DEFAULT_LIFETIME_MS - 160_000);
        expect(computeAlmLaneCellSendsLiveMs({ roleRuns: [toRoleRun(live, [['live-send', 10_000]])], nowEpochMs: 10_000 }))
            .toBe(LIVE_LIFETIME_MS);
        expect(computeAlmLaneCellSendsLiveMs({ roleRuns: [toRoleRun(toPeer, [['peer-send', 10_000]])], nowEpochMs: 10_000 }))
            .toBe(DEFAULT_LIFETIME_MS);
    });

    it('counts a reply at the command purpose\'s lifetime and an RTC lane send at its own or the lane entry\'s, not a raw RTC frame', () => {
        const commands: readonly RallarBlackBoxTestCommand[] = [
            { kind: 'messages.reply', commandId: 'reply', typeId: 't', index: 1, payload: {}, handleId: 'reply-1', timeoutMs: 5_000 },
            { kind: 'rtc.send', commandId: 'lane-stated', transport: 'messages.rtc', send: { typeId: 't', ttlMs: 45_000 }, timeoutMs: 5_000 },
            { kind: 'rtc.send', commandId: 'lane-default', transport: 'messages.rtc', send: { typeId: 't' }, timeoutMs: 5_000 },
            { kind: 'rtc.send', commandId: 'raw', transport: 'realtime', send: { typeId: 't', ttlMs: 900_000 }, timeoutMs: 5_000 }
        ];
        const liveMs = commands.map((command) => {
            const recipe = toRecipe(`one-${command.commandId}`, [command]);
            return computeAlmLaneCellSendsLiveMs({
                roleRuns: [toRoleRun(recipe, [[command.commandId ?? '', 10_000]])],
                nowEpochMs: 10_000
            });
        });

        expect(BrowserRallarMessageSender.DEFAULT_MESSAGE_TTL_MS).toBe(DEFAULT_LIFETIME_MS);
        expect(liveMs).toEqual([DEFAULT_LIFETIME_MS, 45_000, DEFAULT_LIFETIME_MS, 0]);
    });

    it('counts a send in a loop or a parallel group from the end of the command that holds it', () => {
        const nested = toRecipe('nested', [
            { kind: 'loop', commandId: 'paced', count: 3, commands: [toSend('paced-send', { ttlMs: 40_000 })] },
            {
                kind: 'parallel',
                commandId: 'both',
                groups: [{ commands: [toWait('quiet')] }, { commands: [toSend('parallel-send', { ttlMs: 50_000 })] }]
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

    it('counts a send whose command did not pass from now: its message can be created after the recorded end', () => {
        const cutOff = toRoleRun(origin, [['send-1', 1_000], ['entered', 5_000], ['send-2', 15_000, 'not-ok']]);

        expect(computeAlmLaneCellSendsLiveMs({ roleRuns: [cutOff], nowEpochMs: 40_000 })).toBe(RELAYED_LIFETIME_MS);
    });

    it('counts the command after a timed-out or cancelled root\'s last recorded one from now, and none after a failed one', () => {
        const recorded: readonly RecordedEntry[] = [['send-1', 1_000], ['entered', 5_000]];
        const toLiveMs = (end: RootEnd) => computeAlmLaneCellSendsLiveMs({ roleRuns: [toRoleRun(origin, recorded, end)], nowEpochMs: 100_000 });

        expect(toLiveMs('timed-out')).toBe(RELAYED_LIFETIME_MS);
        expect(toLiveMs('cancelled')).toBe(RELAYED_LIFETIME_MS);
        expect(toLiveMs('failed')).toBe(1_000 + RELAYED_LIFETIME_MS - 100_000);
    });

    it('takes the latest expiry over every role, and nothing from a send a failed recipe never reached', () => {
        const stoppedBeforeItsSend = toRoleRun(toRecipe('member', [toWait('start'), toSend('late', { ttlMs: 300_000 })]), [
            ['start', 9_000, 'not-ok']
        ]);
        const sentEarly = toRoleRun(origin, [['send-1', 1_000], ['entered', 60_000]]);

        expect(computeAlmLaneCellSendsLiveMs({ roleRuns: [stoppedBeforeItsSend, sentEarly], nowEpochMs: 61_000 }))
            .toBe(1_000 + RELAYED_LIFETIME_MS - 61_000);
    });

    it('leaves nothing to wait for once every send expired', () => {
        const sentLongAgo = toRoleRun(origin, [['send-1', 1_000], ['entered', 200_000]]);

        expect(computeAlmLaneCellSendsLiveMs({ roleRuns: [sentLongAgo], nowEpochMs: 201_000 })).toBe(0);
    });

    it('reads a root without a recorded result, or with results not its commands from the first, as every send sent now', () => {
        const missing = { recipe: origin, result: undefined };
        const outOfOrder = toRoleRun(origin, [['send-2', 10_000]]);
        const unreadable = { recipe: origin, result: toEnvelope(origin, [{ commandId: 'send-1' }], 'failed') };

        for (const roleRun of [missing, outOfOrder, unreadable]) {
            expect(computeAlmLaneCellSendsLiveMs({ roleRuns: [roleRun], nowEpochMs: 12_000 })).toBe(RELAYED_LIFETIME_MS);
        }
    });
});
