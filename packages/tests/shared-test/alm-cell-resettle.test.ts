import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS } from '@shared-test/rallar-bb-test/barrier/rallar-black-box-barrier-resolution-grace-ms.ts';
import { NON_EXPIRING_SEND_TIMEOUT_MS } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-budgets.ts';
import { ALM_CONFORMANCE_CARRIERS, type AlmConformanceCarrier } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import type { AlmConformanceRole } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import { toAlmCellAuthoredCommands } from '@shared-test/rallar-bb-test/conformance/alm/cell/to-alm-cell-authored-commands.ts';
import {
    toAlmCellResettledRest,
    type AlmCellResettleStepInput
} from '@shared-test/rallar-bb-test/conformance/alm/cell/to-alm-cell-resettled-rest.ts';
import { toAlmCellSettledBody } from '@shared-test/rallar-bb-test/conformance/alm/cell/to-alm-cell-settled-body.ts';
import {
    createAlmConformanceRecipes,
    toAlmConformanceRoleRecipe,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestRuntime
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';

import { CONFORMANCE_BARRIERED_SETTLE, toConformanceInput } from './alm-conformance-test-input.ts';
import { toNestedCommands } from './to-nested-commands.ts';

/**
 * A cell whose body changes the room before a page in it must admit another role's next frame: a group write, or a
 * reconnect, reopen or reload that re-plans the room.
 */
interface ResettledCell {
    readonly scenarioKey: string;
    readonly carrier: AlmConformanceCarrier;
    readonly name: string;
    readonly replans: boolean;
    /** The step each role arrives at `<name>-changed` after; a role not named arrives right after its previous barrier. */
    readonly joinsAfter: Partial<Record<AlmConformanceRole, string>>;
    /** The role whose page left the room with the change, which takes no part in the re-settle. */
    readonly departed?: AlmConformanceRole;
    /** The role whose change replaced its page's document, so its page held no event of the cell before it reconnected. */
    readonly reloaded?: AlmConformanceRole;
    /** The sending role's next send after the change, which every page must admit. */
    readonly nextSend: { readonly role: AlmConformanceRole; readonly name: string; };
}

const RESETTLED_CELLS: readonly ResettledCell[] = [
    {
        scenarioKey: 'leader-confirms',
        carrier: 'rtc',
        name: 'appoint',
        replans: true,
        joinsAfter: { receiver: 'director-appoint' },
        nextSend: { role: 'sender', name: 'send-1' }
    },
    {
        scenarioKey: 'paced-isolation-lists',
        carrier: 'rtc',
        name: 'appoint',
        replans: true,
        joinsAfter: { receiver: 'director-appoint' },
        nextSend: { role: 'sender', name: 'send-0' }
    },
    {
        scenarioKey: 'hand-over-left-out',
        carrier: 'rtc-with-ws-fallback',
        name: 'appoint',
        replans: true,
        joinsAfter: { receiver: 'director-appoint' },
        nextSend: { role: 'sender', name: 'send-1' }
    },
    {
        scenarioKey: 'hand-over-late-joiner',
        carrier: 'rtc-with-ws-fallback',
        name: 'appoint',
        replans: true,
        joinsAfter: { receiver: 'director-appoint' },
        nextSend: { role: 'sender', name: 'send-1' }
    },
    {
        scenarioKey: 'granted-rtc-list-lane-roles',
        carrier: 'rtc',
        name: 'appoint',
        replans: true,
        joinsAfter: { receiver: 'subscribe-receiver', 'recipient-b': 'subscribe-recipient-b' },
        nextSend: { role: 'sender', name: 'publication' }
    },
    {
        scenarioKey: 'subscription-token-count',
        carrier: 'rtc-with-ws-fallback',
        name: 'grant',
        replans: false,
        joinsAfter: { receiver: 'grant-sender-ps', sibling: 'subscribe-sibling' },
        nextSend: { role: 'sender', name: 'probe-two-subscribers' }
    },
    {
        scenarioKey: 'subscription-revoke-disconnected',
        carrier: 'rtc',
        name: 'reopen',
        replans: true,
        joinsAfter: { receiver: 'cue-revoked-sent', sender: 'cue-revoked-received', sibling: 'reopened-presence' },
        nextSend: { role: 'sender', name: 'publication-2-send' }
    },
    {
        scenarioKey: 'own-share-under-inbound',
        carrier: 'rtc',
        name: 'lowered',
        replans: true,
        joinsAfter: { receiver: 'connect-lowered' },
        nextSend: { role: 'receiver', name: 'ready' }
    },
    {
        scenarioKey: 'capacity',
        carrier: 'rtc',
        name: 'lowered',
        replans: true,
        joinsAfter: { sender: 'connect-lowered' },
        nextSend: { role: 'sender', name: 'send-1' }
    },
    {
        scenarioKey: 'paced-capacity',
        carrier: 'rtc',
        name: 'lowered',
        replans: true,
        joinsAfter: { sender: 'connect-lowered' },
        nextSend: { role: 'sender', name: 'send-0' }
    },
    {
        scenarioKey: 'churn-bounded-tracks',
        carrier: 'rtc',
        name: 'raised',
        replans: true,
        joinsAfter: { sender: 'connect-raised' },
        nextSend: { role: 'sender', name: 'open-tracks' }
    },
    {
        scenarioKey: 'edge-order-reload',
        carrier: 'rtc-with-ws-fallback',
        name: 'reload',
        replans: true,
        reloaded: 'sender',
        joinsAfter: { sender: 'reconnect', receiver: 'held-overtaking-send' },
        nextSend: { role: 'sender', name: 'send-4' }
    },
    {
        scenarioKey: 'edge-order-late-join',
        carrier: 'ws',
        name: 'reload',
        replans: true,
        reloaded: 'sender',
        joinsAfter: { sender: 'reconnect', receiver: 'health-during-reload' },
        nextSend: { role: 'receiver', name: 'send-5' }
    },
    {
        scenarioKey: 'subscription-ordered-reconnect',
        carrier: 'rtc',
        name: 'left',
        replans: true,
        departed: 'sibling',
        joinsAfter: { sender: 'sibling-left', 'publisher-b': 'sibling-left', receiver: 'cue-c-p2-confirmed-received' },
        nextSend: { role: 'sender', name: 'probe-receiver-alone' }
    },
    {
        scenarioKey: 'subscription-revoke-disconnected',
        carrier: 'rtc',
        name: 'left',
        replans: true,
        departed: 'sibling',
        joinsAfter: { sender: 'sibling-session-gone', receiver: 'subscribe-receiver' },
        nextSend: { role: 'sender', name: 'probe-receiver-alone' }
    },
    {
        scenarioKey: 'subscription-revoke-disconnected',
        carrier: 'rtc',
        name: 'revoke',
        replans: false,
        departed: 'sibling',
        joinsAfter: { receiver: 'revoke-sender-s', sender: 'assert-publication-1-admitted' },
        nextSend: { role: 'receiver', name: 'cue-revoked' }
    }
];

/**
 * A reload's re-settle may hold the role that arrives last for a grace for `reload-changed`'s verdict, the receiver's
 * 40 000 ms formation poll and a grace, then a page's 5 000 ms head read and 30 000 ms applied wait and a grace.
 */
const RELOAD_RESETTLE_BUDGET_MS = 3 * RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS + 40_000 + 5_000 + 30_000;

/** The phases a re-settle's roles meet at, in order: a re-plan adds the room owner's formation poll and its barrier. */
function toResettlePhases(cell: ResettledCell): readonly string[] {
    return [`${cell.name}-changed`, ...(cell.replans ? [`${cell.name}-settled`] : []), `${cell.name}-applied`];
}

function toBarrieredScenario(cell: Pick<ResettledCell, 'scenarioKey' | 'carrier'>): AlmConformanceScenario {
    return toScenario(cell, true);
}

function toScenario(cell: Pick<ResettledCell, 'scenarioKey' | 'carrier'>, barriered: boolean): AlmConformanceScenario {
    const input = toConformanceInput(cell.carrier);
    const scenarios = createAlmConformanceRecipes(barriered ? { ...input, cellSettle: CONFORMANCE_BARRIERED_SETTLE } : input);
    const scenario = scenarios.find((candidate) => candidate.scenarioKey === cell.scenarioKey);
    expect(scenario, cell.scenarioKey).toBeDefined();
    return scenario!;
}

function toSettleRoles(scenario: AlmConformanceScenario): readonly AlmConformanceRole[] {
    return scenario.roles.filter((role) => role !== 'successor');
}

/** The settle roles that take part in the cell's re-settle: every one but the role that departed with the change. */
function toResettleRoles(scenario: AlmConformanceScenario, cell: ResettledCell): readonly AlmConformanceRole[] {
    return toSettleRoles(scenario).filter((role) => role !== cell.departed);
}

function toRecipe(scenario: AlmConformanceScenario, role: AlmConformanceRole): RallarBlackBoxTestRecipe {
    return toAlmConformanceRoleRecipe(scenario, role)!;
}

/** The role's commands from its `<name>-changed` arrival through its `<name>-applied` barrier. */
function toResettleCommands(recipe: RallarBlackBoxTestRecipe, rolePrefix: string, cell: ResettledCell): readonly RallarBlackBoxTestCommand[] {
    const ids = recipe.commands.map((command) => command.commandId);
    return recipe.commands.slice(ids.indexOf(`${rolePrefix}${cell.name}-changed`), ids.indexOf(`${rolePrefix}${cell.name}-applied`) + 1);
}

/** A page's room and the head its read returns in the applied-head histories below, as the red lane run recorded it. */
const APPLIED_HEAD = { groupRevision: 52, presenceRevision: 37 } as const;

interface AppliedEventInput {
    readonly groupRevision: number;
    readonly presenceRevision: number;
    readonly change?: 'held' | 'removed';
    readonly groupId?: string;
}

/** A page that answers every request with the room's head and records events only when the test does. */
function createHeadPageRuntime(): RallarBlackBoxTestRuntime {
    return createDefaultRallarBlackBoxTestRuntime({
        commandRunner: async (command) =>
            command.kind === 'http.request'
                ? { status: 'ok', value: { status: 200, body: { causalRevision: APPLIED_HEAD } }, nextStatus: 'running' }
                : undefined
    });
}

function recordApplied(
    page: RallarBlackBoxTestRuntime,
    { groupRevision, presenceRevision, change = 'held', groupId = toConformanceInput('ws').group.groupId }: AppliedEventInput
): void {
    const groupRef = { ...toConformanceInput('ws').group, groupId };
    page.recordEvent({
        kind: 'diagnostic',
        topic: 'rallar.browser.group_state.applied',
        severity: 'info',
        payload: { data: { groupRef, groupRevision, presenceRevision, change } }
    });
}

/** What opens the cell's history mark on the page: the first event of one of the role's own commands. */
function recordFirstCommandEvent(page: RallarBlackBoxTestRuntime, commandId: string): void {
    page.recordEvent({ kind: 'diagnostic', topic: 'rallar.bb.rtc.readiness_wait_started', commandId, severity: 'info', payload: {} });
}

/** Runs the role's head read and its applied wait as the cell's recipe holds them, past the wait's own timeout. */
async function runHeadWait(page: RallarBlackBoxTestRuntime, cell: ResettledCell, role: AlmConformanceRole) {
    const rolePrefix = `alm-${cell.carrier}-${cell.scenarioKey}-${role}-`;
    const commands = toRecipe(toBarrieredScenario(cell), role).commands;
    const [read, applied] = ['read', 'applied'].map((step) => commands.find((command) => command.commandId === `${rolePrefix}${cell.name}-head-${step}`)!);
    expect((await page.run(read!)).ok, read!.commandId).toBe(true);
    const outcome = page.run(applied!);
    await vi.advanceTimersByTimeAsync(applied!.timeoutMs!);
    return await outcome;
}

/** The cells whose sender reloads mid-body, on every carrier. */
const RELOADED_CELLS: readonly ResettledCell[] = RESETTLED_CELLS
    .filter((cell) => cell.reloaded !== undefined)
    .flatMap((cell) => ALM_CONFORMANCE_CARRIERS.map((carrier) => ({ ...cell, carrier })));

function toCommandsMs(commands: readonly RallarBlackBoxTestCommand[]): number {
    return commands.reduce((sum, command) => sum + (command.timeoutMs ?? 0) + (command.kind === 'rtc.connect' ? command.readiness?.timeoutMs ?? 0 : 0), 0);
}

describe('alm-conformance re-settle head wait over a page\'s recorded history', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it.each(RELOADED_CELLS)('$scenarioKey over $carrier: the reloaded page\'s wait finds the head it applied before its first command event', async (cell) => {
        const page = createHeadPageRuntime();
        recordApplied(page, { groupRevision: 50, presenceRevision: 37 });
        recordApplied(page, APPLIED_HEAD);
        recordFirstCommandEvent(page, `alm-${cell.carrier}-${cell.scenarioKey}-${cell.reloaded!}-reconnect`);

        const outcome = await runHeadWait(page, cell, cell.reloaded!);
        expect(outcome.error).toBeUndefined();
        expect(outcome).toMatchObject({
            ok: true,
            value: { matched: true, event: { payload: { data: APPLIED_HEAD } } }
        });
    });

    it.each(RELOADED_CELLS)('$scenarioKey over $carrier: the reloaded page\'s wait times out when it never applied the head', async (cell) => {
        const page = createHeadPageRuntime();
        const recordOtherThanTheHead = () => {
            recordApplied(page, { groupRevision: 51, presenceRevision: 37 });
            recordApplied(page, { groupRevision: 52, presenceRevision: 36 });
            recordApplied(page, { ...APPLIED_HEAD, change: 'removed' });
            recordApplied(page, { groupRevision: 99, presenceRevision: 99, groupId: 'room-other' });
        };
        recordOtherThanTheHead();
        recordFirstCommandEvent(page, `alm-${cell.carrier}-${cell.scenarioKey}-${cell.reloaded!}-reconnect`);
        recordOtherThanTheHead();

        expect(await runHeadWait(page, cell, cell.reloaded!)).toMatchObject({ ok: false, error: { code: 'RALLAR_BLACK_BOX_WAIT_TIMEOUT' } });
    });

    it.each(RELOADED_CELLS)('$scenarioKey over $carrier: the page that kept its document does not take an earlier cell\'s head for its own', async (cell) => {
        const createKeptPage = () => {
            const page = createHeadPageRuntime();
            recordApplied(page, { groupRevision: 60, presenceRevision: 40 });
            recordFirstCommandEvent(page, `alm-${cell.carrier}-${cell.scenarioKey}-receiver-ensure-group`);
            recordApplied(page, { groupRevision: 99, presenceRevision: 99, groupId: 'room-other' });
            return page;
        };
        const behind = createKeptPage();
        const caughtUp = createKeptPage();
        recordApplied(caughtUp, APPLIED_HEAD);

        expect(await runHeadWait(behind, cell, 'receiver')).toMatchObject({ ok: false, error: { code: 'RALLAR_BLACK_BOX_WAIT_TIMEOUT' } });
        expect(await runHeadWait(caughtUp, cell, 'receiver')).toMatchObject({
            ok: true,
            value: { matched: true, event: { payload: { data: APPLIED_HEAD } } }
        });
    });
});

describe('alm-conformance mid-cell re-settle', () => {
    it('every settle role meets at the re-settle\'s barriers in order, a re-plan\'s owner polls the room, and every page applies the head between the last two', () => {
        for (const cell of RESETTLED_CELLS) {
            const scenario = toBarrieredScenario(cell);
            const cellPrefix = `alm-${cell.carrier}-${cell.scenarioKey}`;
            const settleRoles = toResettleRoles(scenario, cell);
            for (const role of settleRoles) {
                const rolePrefix = `${cellPrefix}-${role}-`;
                const resettle = toResettleCommands(toRecipe(scenario, role), rolePrefix, cell);
                const owner = role === 'receiver' && cell.replans;

                expect(resettle.map((command) => command.commandId!.slice(rolePrefix.length)), `${cell.scenarioKey} ${role}`).toEqual([
                    `${cell.name}-changed`,
                    ...(owner ? [`${cell.name}-formation-poll`] : []),
                    ...(cell.replans ? [`${cell.name}-settled`] : []),
                    `${cell.name}-head-read`,
                    `${cell.name}-head-applied`,
                    `${cell.name}-applied`
                ]);
                expect(resettle.map((command) => command.kind), `${cell.scenarioKey} ${role}`).toEqual([
                    'barrier',
                    ...(owner ? ['loop'] : []),
                    ...(cell.replans ? ['barrier'] : []),
                    'http.request',
                    'wait',
                    'barrier'
                ]);
                // The hosted combined recipe strips every one of them, as it strips the cell's start settle.
                expect(resettle.every((command) => command.metadata?.cellSettle === 'lane'), `${cell.scenarioKey} ${role}`).toBe(true);
                expect(resettle.filter((command) => command.kind === 'barrier'), `${cell.scenarioKey} ${role}`).toEqual(
                    toResettlePhases(cell).map((phase) => ({
                        kind: 'barrier',
                        commandId: `${rolePrefix}${phase}`,
                        barrierId: `${cellPrefix}-${phase}`,
                        timeoutMs: expect.any(Number),
                        participants: settleRoles,
                        metadata: { cellSettle: 'lane' }
                    }))
                );
            }
        }
    });

    it('the head wait floors both revisions at the page\'s own head read, over its own cell\'s history, or the page\'s when the cell reloaded it', () => {
        for (const cell of RESETTLED_CELLS) {
            const scenario = toBarrieredScenario(cell);
            for (const role of toResettleRoles(scenario, cell)) {
                const rolePrefix = `alm-${cell.carrier}-${cell.scenarioKey}-${role}-`;
                const commands = toRecipe(scenario, role).commands;
                const applied = commands.find((command) => command.commandId === `${rolePrefix}${cell.name}-head-applied`);
                const head = `{resultCache.${rolePrefix}${cell.name}-head-read.value.body.causalRevision`;

                expect(applied, `${cell.scenarioKey} ${role}`).toMatchObject({
                    kind: 'wait',
                    match: {
                        topic: 'rallar.browser.group_state.applied',
                        payloadFields: { 'data.change': 'held' },
                        payloadMinimums: {
                            'data.groupRevision': `${head}.groupRevision}`,
                            'data.presenceRevision': `${head}.presenceRevision}`
                        }
                    },
                    metadata: { cellSettle: 'lane' }
                });
                // A reloaded page holds nothing older than the reload and can apply the head before its cell's mark opens; a
                // page that kept its document opened the mark before the change and still holds earlier cells' events.
                if (role === cell.reloaded) {
                    expect(applied!.metadata, `${cell.scenarioKey} ${role}`).toEqual({ historyFrom: 'page', cellSettle: 'lane' });
                    expect(applied, `${cell.scenarioKey} ${role}`).not.toHaveProperty('match.sinceCommandIdPrefix');
                }
                else {
                    expect(applied!.metadata, `${cell.scenarioKey} ${role}`).toEqual({ cellSettle: 'lane' });
                    expect(applied, `${cell.scenarioKey} ${role}`).toHaveProperty('match.sinceCommandIdPrefix', rolePrefix);
                }
            }
        }
    });

    it('each role arrives at the re-settle right after its change, or right after its previous barrier when it changes nothing', () => {
        for (const cell of RESETTLED_CELLS) {
            const scenario = toBarrieredScenario(cell);
            for (const role of toResettleRoles(scenario, cell)) {
                const rolePrefix = `alm-${cell.carrier}-${cell.scenarioKey}-${role}-`;
                const commands = toRecipe(scenario, role).commands;
                const changedAt = commands.findIndex((command) => command.commandId === `${rolePrefix}${cell.name}-changed`);
                const joinsAfter = cell.joinsAfter[role];

                expect(changedAt, `${cell.scenarioKey} ${role}`).toBeGreaterThan(0);
                if (joinsAfter === undefined) {
                    expect(commands[changedAt - 1]?.kind, `${cell.scenarioKey} ${role}`).toBe('barrier');
                }
                else {
                    expect(commands[changedAt - 1]?.commandId, `${cell.scenarioKey} ${role}`).toBe(`${rolePrefix}${joinsAfter}`);
                }
            }
        }
    });

    it('the sending role\'s next send follows the re-settle\'s applied barrier', () => {
        for (const cell of RESETTLED_CELLS) {
            const { role, name } = cell.nextSend;
            const rolePrefix = `alm-${cell.carrier}-${cell.scenarioKey}-${role}-`;
            const commands = toRecipe(toBarrieredScenario(cell), role).commands;
            const ids = commands.map((command) => command.commandId);
            const appliedAt = ids.indexOf(`${rolePrefix}${cell.name}-applied`);
            const sendAt = ids.indexOf(`${rolePrefix}${name}`);
            const sendsBefore = toNestedCommands(commands.slice(ids.indexOf(`${rolePrefix}${cell.name}-changed`), sendAt))
                .filter((command) => command.kind === 'messages.send');

            expect(appliedAt, cell.scenarioKey).toBeGreaterThan(0);
            expect(sendAt, cell.scenarioKey).toBeGreaterThan(appliedAt);
            expect(toNestedCommands([commands[sendAt]!]).some((command) => command.kind === 'messages.send'), cell.scenarioKey).toBe(true);
            // Between the role's arrival and that send it sends nothing a page in the room must admit.
            expect(sendsBefore.map((command) => command.commandId), cell.scenarioKey).toEqual([]);
        }
    });

    it('a re-settle barrier\'s timeout covers every other role\'s commands since the barrier before it, plus the grace', () => {
        for (const cell of RESETTLED_CELLS) {
            const scenario = toBarrieredScenario(cell);
            const cellPrefix = `alm-${cell.carrier}-${cell.scenarioKey}`;
            const settleRoles = toResettleRoles(scenario, cell);
            const phases = toResettlePhases(cell);
            // Each role's stretch before a barrier starts at its own barrier before it, which for `<name>-changed` is the
            // last one the role met, its `armed` or an earlier re-settle's.
            const segmentMs = (role: AlmConformanceRole, index: number) => {
                const commands = toRecipe(scenario, role).commands;
                const to = commands.findIndex((command) => command.commandId === `${cellPrefix}-${role}-${phases[index]}`);
                const from = commands.slice(0, to).findLastIndex((command) => command.kind === 'barrier');
                return toCommandsMs(commands.slice(from + 1, to));
            };
            for (const [index, phase] of phases.entries()) {
                const othersMs = settleRoles.map((role) =>
                    settleRoles.filter((other) => other !== role).reduce((sum, other) => sum + segmentMs(other, index), 0)
                );
                const timeouts = settleRoles.map((role) =>
                    toRecipe(scenario, role).commands.find((command) => command.commandId === `${cellPrefix}-${role}-${phase}`)!.timeoutMs
                );
                // Every arrival names one timeout, or the control server refuses the later ones as conflicting.
                expect(new Set(timeouts), `${cell.scenarioKey} ${phase}`)
                    .toEqual(new Set([Math.max(...othersMs) + RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS]));
            }
        }
        // leader-confirms: the receiver's 5 000 ms appointment is all the others wait out at `appoint-changed`, and its
        // 40 000 ms formation poll at `appoint-settled`, since the leader is a planning input; at `appoint-applied` the
        // first arrival waits out the two other pages' head reads, 5 000 ms each, and their 30 000 ms applied waits; each
        // barrier adds the 10 000 ms grace.
        const leaderConfirms = toBarrieredScenario({ scenarioKey: 'leader-confirms', carrier: 'rtc' });
        expect(
            toRecipe(leaderConfirms, 'sender').commands.filter((command) => command.kind === 'barrier').slice(3).map((barrier) => barrier.timeoutMs)
        ).toEqual([15_000, 50_000, 80_000]);
    });

    it('a cell created without cellSettle carries no re-settle, and a barriered recipe\'s authored commands leave every one out', () => {
        for (const cell of RESETTLED_CELLS) {
            const plain = toScenario(cell, false);
            const barriered = toBarrieredScenario(cell);
            for (const role of plain.roles) {
                const rolePrefix = `alm-${cell.carrier}-${cell.scenarioKey}-${role}-`;
                const plainIds = toNestedCommands(toRecipe(plain, role).commands).map((command) => command.commandId);
                const resettleIds = [
                    ...toResettlePhases(cell),
                    `${cell.name}-formation-poll`,
                    `${cell.name}-head-read`,
                    `${cell.name}-head-applied`
                ].map((name) => `${rolePrefix}${name}`);
                const authored = toAlmCellAuthoredCommands(toRecipe(barriered, role).commands);
                const { prologue, body } = barriered.partsByRole[role]!;

                expect(plainIds.filter((id) => resettleIds.includes(id!)), `${cell.scenarioKey} ${role}`).toEqual([]);
                expect(authored.filter((command) => resettleIds.includes(command.commandId!)), `${cell.scenarioKey} ${role}`).toEqual([]);
                expect(authored, `${cell.scenarioKey} ${role}`).toEqual([...prologue, ...body]);
            }
        }
    });

    it('edge-order-reload\'s held send lives the cell\'s deadline and the re-settle\'s budget, the overtaking send and the receiver\'s arrivals a send\'s budget more', () => {
        for (const barriered of [true, false]) {
            const scenario = toScenario({ scenarioKey: 'edge-order-reload', carrier: 'rtc' }, barriered);
            const deadlineMs = toConformanceInput('rtc').deadlineMs;
            // The sender arrives last at `reload-changed`.
            const resettleBudgetMs = RELOAD_RESETTLE_BUDGET_MS;
            const send = (index: number) =>
                toRecipe(scenario, 'sender').commands.find((command) => command.commandId === `alm-rtc-edge-order-reload-sender-send-${index}`);
            const received = toRecipe(scenario, 'receiver').commands.find((command) => command.commandId === 'alm-rtc-edge-order-reload-receiver-received-7');

            expect(send(2), `${barriered}`).toMatchObject({ ttlMs: deadlineMs + resettleBudgetMs });
            expect(send(3), `${barriered}`).toMatchObject({ ttlMs: deadlineMs + resettleBudgetMs + NON_EXPIRING_SEND_TIMEOUT_MS });
            expect(received, `${barriered}`).toMatchObject({ timeoutMs: deadlineMs + NON_EXPIRING_SEND_TIMEOUT_MS + resettleBudgetMs });
            // The receiver waits out send 2's lifetime either way, so every recipe runs its growth longer; a barriered cell's
            // also runs the re-settle's own budget.
            expect(toRecipe(scenario, 'receiver').metadata?.almRecipeRunExtensionMs, `${barriered}`)
                .toBe(barriered ? 2 * resettleBudgetMs : resettleBudgetMs);
        }
    });

    it('edge-order-late-join\'s open send lives the browser\'s default lifetime and the reload re-settle\'s budget, whether or not the cell re-settles', () => {
        for (const barriered of [true, false]) {
            const scenario = toScenario({ scenarioKey: 'edge-order-late-join', carrier: 'rtc' }, barriered);
            const send4 = toNestedCommands(toRecipe(scenario, 'receiver').commands)
                .find((command) => command.commandId === 'alm-rtc-edge-order-late-join-receiver-send-4');

            // The stream's sender arrives last at `reload-changed`; the open send must still be able to arrive at send 5.
            expect(send4, `${barriered}`).toMatchObject({ kind: 'messages.send', ttlMs: 30_000 + RELOAD_RESETTLE_BUDGET_MS });
            expect(RELOAD_RESETTLE_BUDGET_MS).toBe(105_000);
        }
    });

    it('every role recipe of a re-settled barriered cell runs each re-settle\'s budget past its own, and an unsettled one none of it', () => {
        // A write's re-settle holds its last arrival for two graces and a page's 5 000 ms head read and 30 000 ms applied
        // wait; a re-plan's adds the owner's 40 000 ms formation poll and a third grace.
        const budgetMs = (cell: ResettledCell) => (cell.replans ? 3 : 2) * RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS + (cell.replans ? 40_000 : 0) + 35_000;
        for (const cell of RESETTLED_CELLS) {
            const barriered = toBarrieredScenario(cell);
            const plain = toScenario(cell, false);
            // A cell may re-settle more than once; a departed role's recipe runs each budget too, since it may go on after.
            const cellResettles = RESETTLED_CELLS.filter((other) => other.scenarioKey === cell.scenarioKey && other.carrier === cell.carrier);
            for (const role of plain.roles) {
                const ownMs = toRecipe(plain, role).metadata?.almRecipeRunExtensionMs;
                const resettlesMs = cellResettles.reduce((sum, resettle) => sum + budgetMs(resettle), 0);
                const expectedMs = (typeof ownMs === 'number' ? ownMs : 0) + resettlesMs;

                expect(toRecipe(barriered, role).metadata?.almRecipeRunExtensionMs, `${cell.scenarioKey} ${role}`).toBe(expectedMs || undefined);
            }
        }
        // churn-bounded-tracks' own extension is its sender's body, which the re-settle's budget adds to.
        const churn = toScenario({ scenarioKey: 'churn-bounded-tracks', carrier: 'rtc' }, false);
        expect(toRecipe(churn, 'sender').metadata?.almRecipeRunExtensionMs).toBeGreaterThan(0);
        expect(budgetMs(RESETTLED_CELLS.find((cell) => cell.scenarioKey === 'subscription-token-count')!)).toBe(55_000);
        expect(RELOAD_RESETTLE_BUDGET_MS).toBe(budgetMs(RESETTLED_CELLS.find((cell) => cell.scenarioKey === 'edge-order-reload')!));
    });

    it('a re-settle\'s ids must be its role\'s own: no name may make a barrier or command id the recipe already holds', () => {
        const scenario = toBarrieredScenario({ scenarioKey: 'subscription-ordered-reconnect', carrier: 'rtc' });
        const toBody = (resettles: AlmCellResettleStepInput['resettles']) => () =>
            toAlmCellSettledBody({
                input: { ...toConformanceInput('rtc'), cellSettle: CONFORMANCE_BARRIERED_SETTLE },
                scenarioId: 'subscription-ordered-reconnect',
                scenarioKey: 'subscription-ordered-reconnect',
                role: 'receiver',
                roles: scenario.roles,
                messages: {},
                connect: undefined,
                roomTopology: 'kept',
                resettles
            }, scenario.partsByRole);
        const resettleOf = (name: string) => ({ name, change: 'replan' as const, departed: 'sibling' as const, after: {} });

        expect(toBody([resettleOf('left'), resettleOf('later')])).not.toThrow();
        // `formation-settled` is the start settle's barrier, `head-applied` its applied wait, and `reentered-head-read`
        // the receiver's own read of the head that carries the sibling's re-entered election.
        for (const [name, id] of [['formation', 'formation-settled'], ['head', 'head-applied'], ['reentered', 'reentered-head-read']]) {
            expect(toBody([resettleOf(name!)]), name).toThrow(`alm-rtc-subscription-ordered-reconnect-receiver-${id}`);
        }
        expect(toBody([resettleOf('left'), resettleOf('left')])).toThrow('alm-rtc-subscription-ordered-reconnect-receiver-left-changed');
        expect(() =>
            toAlmCellResettledRest({
                input: { ...toConformanceInput('rtc'), cellSettle: CONFORMANCE_BARRIERED_SETTLE },
                scenarioId: 'leader-confirms',
                scenarioKey: 'leader-confirms',
                role: 'receiver',
                roles: ['sender', 'receiver'],
                messages: {},
                connect: undefined,
                roomTopology: 'kept',
                resettles: [{ name: 'appoint', change: 'write', after: { receiver: 'director-appoint' } }]
            }, [])
        ).toThrow('The appoint re-settle follows alm-rtc-leader-confirms-receiver-director-appoint');
    });

    it('every barriered cell that re-settles mid-body is pinned above, by its name', () => {
        const declared = new Set(
            ALM_CONFORMANCE_CARRIERS.flatMap((carrier) =>
                createAlmConformanceRecipes({ ...toConformanceInput(carrier), cellSettle: CONFORMANCE_BARRIERED_SETTLE }).flatMap((scenario) =>
                    scenario.roles.flatMap((role) =>
                        toRecipe(scenario, role).commands.flatMap((command) => {
                            const name = command.kind === 'barrier'
                                ? new RegExp(`^alm-${carrier}-${scenario.scenarioKey}-${role}-(.+)-changed$`).exec(command.commandId ?? '')?.[1]
                                : undefined;
                            return name === undefined ? [] : [`${scenario.scenarioKey} ${name}`];
                        })
                    )
                )
            )
        );

        expect([...declared].toSorted()).toEqual([...new Set(RESETTLED_CELLS.map((cell) => `${cell.scenarioKey} ${cell.name}`))].toSorted());
    });

    it('subscription-revoke-disconnected\'s sibling polls for its revoked rows across the leave\'s proof and the left re-settle, at a pace its loop can hold', () => {
        for (const barriered of [true, false]) {
            const scenario = toScenario({ scenarioKey: 'subscription-revoke-disconnected', carrier: 'rtc' }, barriered);
            const poll = toRecipe(scenario, 'sibling').commands
                .find((command) => command.commandId === 'alm-rtc-subscription-revoke-disconnected-sibling-rows-revoked');

            // The 90 000 ms subscription phase, the sender's 90 000 ms wait for the leaving cue and its 95 000 ms poll that
            // the sibling's session left, and the left re-settle's 105 000 ms; at 250 ms the 2-command attempts would
            // pass the loop's 2 000-command limit, so the poll runs every 500 ms.
            expect(poll, `${barriered}`).toMatchObject({ kind: 'loop', durationMs: 380_000, intervalMs: 500, count: 760, timeoutMs: 385_000 });
            // The poll is the cell's longest step, which every role's recipe runs; a barriered cell adds its three re-settles.
            expect(toRecipe(scenario, 'sender').metadata?.almRecipeRunExtensionMs, `${barriered}`)
                .toBe(barriered ? 385_000 + 105_000 + 55_000 + 105_000 : 385_000);
        }
    });

    it('a departed role takes no part in its re-settle: no barrier names it, its recipe carries none of it, and the others still meet before the next send', () => {
        for (const cell of RESETTLED_CELLS.filter((candidate) => candidate.departed !== undefined)) {
            const scenario = toBarrieredScenario(cell);
            const cellPrefix = `alm-${cell.carrier}-${cell.scenarioKey}`;
            const departed = cell.departed!;
            const departedIds = toNestedCommands(toRecipe(scenario, departed).commands).map((command) => command.commandId);
            const resettleBarriers = toResettleRoles(scenario, cell).flatMap((role) =>
                toRecipe(scenario, role).commands.filter((command) =>
                    command.kind === 'barrier' && toResettlePhases(cell).some((phase) => command.commandId === `${cellPrefix}-${role}-${phase}`)
                )
            );

            expect(departedIds.filter((id) => id!.startsWith(`${cellPrefix}-${departed}-${cell.name}-`)), cell.scenarioKey).toEqual([]);
            expect(resettleBarriers.length, cell.scenarioKey).toBe(toResettleRoles(scenario, cell).length * toResettlePhases(cell).length);
            for (const barrier of resettleBarriers) {
                expect(barrier.kind === 'barrier' && barrier.participants, cell.scenarioKey).toEqual(toResettleRoles(scenario, cell));
            }
        }
    });

    it('a departed role must be a settle role of the cell other than the room\'s owner, and names no step of its own', () => {
        const toRest = (resettle: AlmCellResettleStepInput['resettles'][number]) => {
            const step: AlmCellResettleStepInput = {
                input: { ...toConformanceInput('rtc'), cellSettle: CONFORMANCE_BARRIERED_SETTLE },
                scenarioId: 'subscription-ordered-reconnect',
                scenarioKey: 'subscription-ordered-reconnect',
                role: 'sender',
                roles: ['sender', 'receiver', 'publisher-b', 'sibling'],
                messages: {},
                connect: undefined,
                roomTopology: 'kept',
                resettles: [resettle]
            };
            return () => toAlmCellResettledRest(step, []);
        };
        const departing = (departed: AlmConformanceRole, after: AlmCellResettleStepInput['resettles'][number]['after'] = {}) => ({
            name: 'left',
            change: 'replan' as const,
            departed,
            after
        });

        expect(toRest(departing('sibling'))).not.toThrow();
        for (const departed of ['recipient-b', 'successor', 'receiver'] as const) {
            expect(toRest(departing(departed)), departed).toThrow(`departs ${departed}`);
        }
        expect(toRest(departing('sibling', { sibling: 'product-socket-close' }))).toThrow('departs sibling');
    });
});
