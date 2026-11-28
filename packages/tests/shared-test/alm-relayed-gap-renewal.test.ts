import { describe, expect, it } from 'vitest';

import { isRallarBlackBoxTestMessagesSendCommand } from '@shared-test/rallar-bb-test/alm/is-rallar-black-box-test-messages-send-command.ts';
import { ALM_CONFORMANCE_CARRIERS } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import type { AlmConformanceRole } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import { computeAlmRecipeRunTimeoutMs } from '@shared-test/rallar-bb-test/conformance/alm/alm-recipe-run-extension.ts';
import { createAlmConformanceRecipes, type AlmConformanceScenario } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import {
    assessAlmConformanceIdentity,
    type AlmConformanceIdentityParticipant
} from '@shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-conformance-identity.ts';
import { assessAlmLayoutHeld } from '@shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-layout-held.ts';
import { assessAlmRelayedGapRenewal } from '@shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-relayed-gap-renewal.ts';
import { ALM_LANE_FAMILY_TIMEOUT_MS } from '@shared-test/rallar-bb-test/conformance/alm/lane/alm-lane-family-timeout-ms.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestEvent,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestResult
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import {
    resolveWaitMatchResultReferences,
    resolveWaitTimeoutFromEpochMs
} from '@shared-test/rallar-bb-test/wait/resolve-wait-match-result-references.ts';
import { resolveLatestWaitEvent } from '@shared-test/rallar-bb-test/wait/wait-event-match.ts';
import type { ALInboundDispatchDisposition } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';

const RUN_ID = 'run-relayed-gap-renewal';
const ROLES: readonly AlmConformanceRole[] = ['sender', 'receiver', 'recipient-b'];
const ORIGINS: readonly AlmConformanceRole[] = ['sender', 'receiver'];
const SEQS = [1, 2, 3] as const;
/** The receivers' last request leaves at most (1 + 2 + 4) s, each interval stretched 1.5 times, after the gap opened. */
const HOLD_BUDGET_MS = (1_000 + 2_000 + 4_000) * 1.5 + 19_500;
const RELEASE_BUDGET_MS = 30_000;
/**
 * The lane's ordinary recipe budget and the grace it gives a recipe's own result, private to
 * `tests/playwright/rallar-black-box/full-stack-helpers.ts` and restated as `alm-conformance-fairness.test.ts` does.
 */
const LANE_RECIPE_RUN_MS = 180_000;
const LANE_RESULT_GRACE_MS = 30_000;
/**
 * The slowest recorded three-agent family over rtc in front of the two cells: run 46060486161 took 881 s for the family,
 * of which the two cells took 76 s and 94 s.
 */
const THREE_AGENT_FAMILY_BEFORE_THE_CELLS_MS = 711_000;
const CELLS = [
    { key: 'relayed-gap-renewal', requestNumber: 3, ack: 'receiver', handleState: 'acknowledged' },
    { key: 'relayed-unreceipted-gap-renewal', requestNumber: 2, ack: 'none', handleState: 'transport-accepted' }
] as const;

type RelayedGapRenewalKey = (typeof CELLS)[number]['key'];

/** Who sent each request an origin admitted: every receiver itself, or a relay for its far receiver. */
type OriginRoute = 'relayed' | 'direct';

/** How an origin's gap request waits recorded: by whom each admitted request was sent, and its number. */
interface OriginRecord {
    readonly route: OriginRoute;
    readonly requestNumber: number;
}

function toScenario(key: RelayedGapRenewalKey): AlmConformanceScenario & { readonly recipientB: RallarBlackBoxTestRecipe; } {
    const scenario = createAlmConformanceRecipes(toConformanceInput('rtc'))
        .find((candidate) => candidate.scenarioKey === key);
    if (scenario?.recipientB === undefined) {
        throw new Error(`The generated ${key} scenario must declare recipient-b.`);
    }
    return { ...scenario, recipientB: scenario.recipientB };
}

/** The two pages that originate a track, each with its recipe. */
function toOriginRecipes(
    scenario: ReturnType<typeof toScenario>
): readonly (readonly [AlmConformanceRole, RallarBlackBoxTestRecipe])[] {
    return [['sender', scenario.sender], ['receiver', scenario.receiver]];
}

function toOtherRoles(role: AlmConformanceRole): readonly AlmConformanceRole[] {
    return ROLES.filter((candidate) => candidate !== role);
}

/**
 * The longest the recipe's commands from `firstId` to `lastId`, both included, can run one after another. The origin's
 * two request waits share one budget from its third send, so the range counts the first and leaves the second out.
 */
function toRangeMs(recipe: RallarBlackBoxTestRecipe, firstId: string, lastId: string): number {
    const ids = toCommandIds(recipe);
    const range = recipe.commands.slice(ids.indexOf(firstId), ids.indexOf(lastId) + 1);
    const firstRequestWait = range.find((command) => command.commandId?.includes('-gap-request-'));
    expect(range.at(-1)?.commandId).toBe(lastId);
    return range
        .filter((command) => !command.commandId?.includes('-gap-request-') || command === firstRequestWait)
        .reduce((sum, command) => sum + (command.timeoutMs ?? Number.NaN), 0);
}

/**
 * How long a receiver may wait, from its entry into an origin's track, for that track's third send: every command of
 * the origin after its first send up to its release, then the release budget for the held send to arrive.
 */
function toTrackBudgetMs(origin: RallarBlackBoxTestRecipe, page: string): number {
    const ids = toCommandIds(origin);
    return toRangeMs(origin, ids[ids.indexOf(`${page}-send-1`) + 1]!, `${page}-release-message-2-rtc`) +
        RELEASE_BUDGET_MS;
}

function toCommandIds(recipe: RallarBlackBoxTestRecipe): readonly string[] {
    return recipe.commands.map((command) => command.commandId ?? '');
}

function toCommand(recipe: RallarBlackBoxTestRecipe, commandId: string): RallarBlackBoxTestCommand | undefined {
    return recipe.commands.find((command) => command.commandId === commandId);
}

/** The admitted NACK a gap request wait recorded: relayed, the middle sent it for the far receiver. */
function toGapRequestValue(commandId: string, requestNumber: number, route: OriginRoute) {
    const logicalRecipientPeerId = commandId.endsWith('-for-recipient-b') ? 'recipient-b-session' : 'peer-session';
    return {
        matched: true,
        event: {
            payload: {
                data: {
                    kind: 'control-admission',
                    outcome: 'committed',
                    nackReason: 'gap',
                    nackGapRequestNumber: requestNumber,
                    nackLogicalRecipientPeerId: logicalRecipientPeerId,
                    nackFromPeerId: route === 'relayed' ? 'middle-session' : logicalRecipientPeerId
                }
            }
        }
    };
}

/** Every command of the recipe recorded ok; a gap request wait recorded its admitted NACK by the origin's route. */
function toParticipant(role: string, recipe: RallarBlackBoxTestRecipe, record: OriginRecord): AlmConformanceIdentityParticipant {
    const results = recipe.commands.map((command): RallarBlackBoxTestResult => ({
        commandId: command.commandId!,
        kind: command.kind,
        value: command.commandId?.includes('-gap-request-')
            ? toGapRequestValue(command.commandId, record.requestNumber, record.route)
            : {},
        ok: true,
        status: 'ok',
        startedAtEpochMs: 1,
        endedAtEpochMs: 2,
        durationMs: 1
    }));
    const commandId = `${role}-root`;
    return {
        role,
        agentId: role,
        commandId,
        recipe,
        result: {
            kind: 'result',
            protocolVersion: 1,
            runId: RUN_ID,
            agentId: role,
            commandId,
            ok: true,
            result: {
                commandId,
                kind: 'recipe.run',
                value: { recipeId: recipe.recipeId, results },
                ok: true,
                status: 'ok',
                startedAtEpochMs: 1,
                endedAtEpochMs: 2,
                durationMs: 1
            }
        }
    };
}

function toRecordedResults(
    participant: AlmConformanceIdentityParticipant
): ReadonlyMap<string, RallarBlackBoxTestResult> {
    const value = participant.result?.result?.value as { readonly results: readonly RallarBlackBoxTestResult[]; };
    return new Map(value.results.map((result) => [result.commandId, result]));
}

interface AssessRouteInput {
    readonly key: RelayedGapRenewalKey;
    readonly sender: OriginRoute;
    readonly owner: OriginRoute;
    readonly senderRecipe?: RallarBlackBoxTestRecipe;
    /** Absent, the number each origin waits for. */
    readonly admittedRequestNumber?: number;
}

function assessRoutes({ key, sender, owner, senderRecipe, admittedRequestNumber }: AssessRouteInput): readonly string[] {
    const scenario = toScenario(key);
    const requestNumber = admittedRequestNumber ?? CELLS.find((cell) => cell.key === key)!.requestNumber;
    return assessAlmConformanceIdentity({
        runId: RUN_ID,
        roles: ROLES,
        participants: [
            toParticipant('sender', senderRecipe ?? scenario.sender, { route: sender, requestNumber }),
            toParticipant('receiver', scenario.receiver, { route: owner, requestNumber }),
            toParticipant('recipient-b', scenario.recipientB, { route: 'direct', requestNumber })
        ]
    });
}

/** The origin's outbound diagnostic of one committed gap NACK, the event a gap request wait matches. */
function toGapRequestEvent(requestNumber: number, logicalRecipientPeerId: string): RallarBlackBoxTestEvent {
    return {
        eventId: `gap-request-${requestNumber}-${logicalRecipientPeerId}`,
        kind: 'diagnostic',
        topic: 'rallar.browser.alm.outbound_diagnostics',
        atEpochMs: 1,
        payload: {
            data: {
                kind: 'control-admission',
                outcome: 'committed',
                nackReason: 'gap',
                nackGapRequestNumber: requestNumber,
                nackLogicalRecipientPeerId: logicalRecipientPeerId,
                nackFromPeerId: 'middle-session'
            }
        }
    };
}

/** A page's inbound diagnostic of one decision on a release's effect: its claim settled, or it handed the send over. */
function toReleaseEvent(effectId: string, decision: 'claim-settled' | ALInboundDispatchDisposition): RallarBlackBoxTestEvent {
    const data = decision === 'claim-settled'
        ? { kind: 'claim-settled', effectId, msgId: null, typeId: null, subjectMsgId: null, payloadKind: 'release-buffered' }
        : {
            kind: 'dispatch-decision',
            lane: 'durable',
            workerId: 'inbound-worker',
            effectId,
            msgId: 'msg-3',
            typeId: 'alm.conformance',
            carrier: 'rtc',
            attempts: 1,
            atEpochMs: 1,
            disposition: decision
        };
    return { eventId: `${decision}-${effectId}`, kind: 'diagnostic', topic: 'rallar.browser.alm.inbound_diagnostics', atEpochMs: 1, payload: { data } };
}

/** The accepted layout two reads of an origin recorded, and where its recipe ended. */
interface LayoutRecord {
    readonly beforeHold: GroupLayoutIdentity;
    readonly afterRelease: GroupLayoutIdentity;
    /** Absent, every command recorded ok; otherwise the command the recipe failed at, the last it recorded. */
    readonly failedAt?: string;
}

/** An origin's recorded run, the two layout reads holding the identities `record` names, the other results empty. */
function toLayoutParticipant(
    role: AlmConformanceRole,
    recipe: RallarBlackBoxTestRecipe,
    record: LayoutRecord
): AlmConformanceIdentityParticipant {
    const ids = toCommandIds(recipe);
    const recorded = record.failedAt === undefined ? recipe.commands : recipe.commands.slice(0, ids.indexOf(record.failedAt) + 1);
    const results = recorded.map((command): RallarBlackBoxTestResult => {
        const failed = command.commandId === record.failedAt;
        const identity = command.commandId?.endsWith('-path-before-hold')
            ? record.beforeHold
            : command.commandId?.endsWith('-path-after-release')
            ? record.afterRelease
            : undefined;
        return {
            commandId: command.commandId!,
            kind: command.kind,
            value: identity === undefined ? {} : { rallar: { formation: { accepted: { identity } } } },
            ok: !failed,
            status: failed ? 'failed' : 'ok',
            startedAtEpochMs: 1,
            endedAtEpochMs: 2,
            durationMs: 1
        } satisfies RallarBlackBoxTestResult;
    });
    const participant = toParticipant(role, recipe, { route: 'direct', requestNumber: 3 });
    const root = participant.result!.result!;
    const ok = record.failedAt === undefined;
    return {
        ...participant,
        result: {
            ...participant.result!,
            ok,
            result: { ...root, ok, status: ok ? 'ok' : 'failed', value: { recipeId: recipe.recipeId, results } }
        }
    };
}

describe.each(CELLS)('the $key cell', ({ key, requestNumber, ack, handleState }) => {
    const prefix = `alm-rtc-${key}`;
    const layout: GroupLayoutIdentity = { groupRevision: 4, presenceRevision: 9, version: 14, state: 'active' };

    it('reads each origin\'s accepted layout before its hold and right after its release, asserting nothing', () => {
        const scenario = toScenario(key);
        for (const [role, recipe] of toOriginRecipes(scenario)) {
            const page = `${prefix}-${role}`;
            const ids = toCommandIds(recipe);
            const reads = [`${page}-path-before-hold`, `${page}-path-after-release`];

            expect(reads.map((id) => toCommand(recipe, id)?.kind), role).toEqual(['health', 'health']);
            expect(ids.indexOf(reads[0]!), role).toBe(ids.indexOf(`${page}-hold-rtc`) - 1);
            expect(ids.indexOf(reads[1]!), role).toBe(ids.indexOf(`${page}-release-message-2-rtc`) + 1);
            expect(recipe.commands.filter((command) => reads.some((id) => JSON.stringify(command).includes(`resultCache.${id}`))))
                .toEqual([]);
        }
    });

    it('judges no layout change when both reads of each origin name the same layout', () => {
        const scenario = toScenario(key);

        expect(
            assessAlmLayoutHeld(
                toOriginRecipes(scenario).map(([role, recipe]) => toLayoutParticipant(role, recipe, { beforeHold: layout, afterRelease: layout }))
            )
        ).toEqual([]);
    });

    it('names the cell, the role, the key and both values when the layout changed under an origin\'s hold', () => {
        const scenario = toScenario(key);
        const replanned = { ...layout, version: 15 };

        expect(assessAlmLayoutHeld([
            toLayoutParticipant('sender', scenario.sender, { beforeHold: layout, afterRelease: layout }),
            toLayoutParticipant('receiver', scenario.receiver, { beforeHold: layout, afterRelease: replanned })
        ])).toEqual([`${key} receiver: the accepted layout changed under the hold: version 14 before it, 15 after its release.`]);
    });

    it('names a layout change under the hold even when the origin\'s recipe failed at a later handle', () => {
        const scenario = toScenario(key);
        const replanned = { ...layout, groupRevision: 5 };
        const failedAt = `${prefix}-sender-observe-${handleState}-2`;

        expect(assessAlmLayoutHeld([
            toLayoutParticipant('sender', scenario.sender, { beforeHold: layout, afterRelease: replanned, failedAt })
        ])).toEqual([`${key} sender: the accepted layout changed under the hold: groupRevision 4 before it, 5 after its release.`]);
    });

    it('judges nothing for an origin whose recipe ended before its read after the release', () => {
        const scenario = toScenario(key);
        const failedAt = `${prefix}-sender-gap-request-${requestNumber}-for-receiver`;

        expect(assessAlmLayoutHeld([
            toLayoutParticipant('sender', scenario.sender, { beforeHold: layout, afterRelease: { ...layout, version: 15 }, failedAt })
        ])).toEqual([]);
    });

    it('waits, for each track, for the release that handed the third send to the application', () => {
        const scenario = toScenario(key);
        const wait = toCommand(scenario.recipientB, `${prefix}-recipient-b-release-buffered-3-sender`);
        const cueId = `alm-rtc-${key}-cues-recipient-b-cue-sender-here-received`;
        const resultCache = {
            [cueId]: {
                commandId: cueId,
                kind: 'wait',
                ok: true,
                status: 'ok',
                value: { event: { payload: { senderId: 'sender-session' } } },
                startedAtEpochMs: 1,
                endedAtEpochMs: 2,
                durationMs: 1
            } satisfies RallarBlackBoxTestResult
        };
        if (wait?.kind !== 'wait') {
            throw new Error('The track step must be a wait.');
        }
        const match = resolveWaitMatchResultReferences(wait.match, resultCache).fold(({ reference }) => {
            throw new Error(`Unresolved reference: ${reference}`);
        }, (resolved) => resolved);
        const release = `release:${encodeURIComponent(`${prefix}:sender:sender-session:0`)}:3`;
        const matches = (event: RallarBlackBoxTestEvent) => resolveLatestWaitEvent([event], match) !== undefined;

        expect(matches(toReleaseEvent(release, 'port-returned'))).toBe(true);
        // The claim settles also when the release hands nothing over, which is how a dropped send ends.
        expect(matches(toReleaseEvent(release, 'claim-settled'))).toBe(false);
        expect(matches(toReleaseEvent(release, 'port-retry'))).toBe(false);
        expect(matches(toReleaseEvent(release.replace(/:3$/u, ':2'), 'port-returned'))).toBe(false);
    });

    it('runs over rtc alone, three-agent, in a room it reshapes', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const keys = createAlmConformanceRecipes(toConformanceInput(carrier)).map((scenario) => scenario.scenarioKey);
            expect(keys.includes(key), carrier).toBe(carrier === 'rtc');
        }
        const scenario = toScenario(key);
        expect(scenario.laneFamily).toBe('three-agent');
        expect(scenario.roomTopology).toBe('reshaped');
        expect(scenario.roles).toEqual(ROLES);
    });

    it(`holds each origin's second send until it admitted request ${requestNumber} from both receivers, then releases it`, () => {
        const scenario = toScenario(key);
        for (const [role, recipe] of [['sender', scenario.sender], ['receiver', scenario.receiver]] as const) {
            const ids = toCommandIds(recipe);
            const page = `${prefix}-${role}`;
            const waits = ROLES.filter((recipient) => recipient !== role)
                .map((recipient) => ids.indexOf(`${page}-gap-request-${requestNumber}-for-${recipient}`));
            const releases = ids.flatMap((id, index) => id.startsWith(`${page}-release-message-2`) ? [index] : []);

            expect(ids.indexOf(`${page}-hold-message-2-rtc`)).toBeLessThan(ids.indexOf(`${page}-send-3`));
            expect(waits.every((index) => index > ids.indexOf(`${page}-send-3`)), role).toBe(true);
            expect(releases, role).toEqual([Math.max(...waits) + 1]);
        }
    });

    it('gives both of an origin\'s request waits one budget counted from its third send', () => {
        const scenario = toScenario(key);
        for (const [role, recipe] of toOriginRecipes(scenario)) {
            const page = `${prefix}-${role}`;
            const waits = toOtherRoles(role)
                .map((recipient) => toCommand(recipe, `${page}-gap-request-${requestNumber}-for-${recipient}`));

            expect(waits, role).toEqual(waits.map(() =>
                expect.objectContaining({
                    timeoutMs: HOLD_BUDGET_MS,
                    timeoutFrom: `{resultCache.${page}-send-3.endedAtEpochMs}`
                })
            ));
        }
    });

    it('resolves that anchor to the epoch the third send\'s result holds', () => {
        const page = `${prefix}-sender`;
        const wait = toCommand(toScenario(key).sender, `${page}-gap-request-${requestNumber}-for-receiver`);
        const resultCache = {
            [`${page}-send-3`]: {
                commandId: `${page}-send-3`,
                kind: 'messages.send',
                ok: true,
                status: 'ok',
                value: { msgId: 'msg-3' },
                startedAtEpochMs: 500,
                endedAtEpochMs: 1_000,
                durationMs: 500
            } satisfies RallarBlackBoxTestResult
        };
        if (wait?.kind !== 'wait' || wait.timeoutFrom === undefined) {
            throw new Error('The gap request step must be a wait that counts from an anchor.');
        }

        expect(resolveWaitTimeoutFromEpochMs(wait.timeoutFrom, resultCache).fold(() => undefined, (epochMs) => epochMs))
            .toBe(1_000);
    });

    it('states a lifetime on every send that covers every command between the held send and its handle, and keeps each send\'s command budget', () => {
        const scenario = toScenario(key);
        for (const [role, recipe] of toOriginRecipes(scenario)) {
            const page = `${prefix}-${role}`;
            const lifetimeMs = toRangeMs(recipe, `${page}-send-2`, `${page}-observe-${handleState}-2`);
            const sends = SEQS.map((seq) => toCommand(recipe, `${page}-send-${seq}`));

            expect(sends, role).toEqual(SEQS.map(() => expect.objectContaining({ kind: 'messages.send', timeoutMs: 10_000, ttlMs: lifetimeMs })));
        }
    });

    it('reads the held send\'s handle within the release budget and the others within the ordinary one', () => {
        const scenario = toScenario(key);
        for (const [role, recipe] of toOriginRecipes(scenario)) {
            const page = `${prefix}-${role}`;

            expect(SEQS.map((seq) => toCommand(recipe, `${page}-observe-${handleState}-${seq}`)?.timeoutMs), role)
                .toEqual([10_000, RELEASE_BUDGET_MS, 10_000]);
        }
    });

    it('bounds each page\'s wait for a track from its own entry into that track', () => {
        const scenario = toScenario(key);
        const recipes = new Map<AlmConformanceRole, RallarBlackBoxTestRecipe>([
            ['sender', scenario.sender],
            ['receiver', scenario.receiver],
            ['recipient-b', scenario.recipientB]
        ]);
        for (const [role, recipe] of recipes) {
            for (const origin of ORIGINS.filter((candidate) => candidate !== role)) {
                const page = `${prefix}-${role}`;

                expect(toCommand(recipe, `${page}-release-buffered-3-${origin}`), `${role} ${origin}`).toMatchObject({
                    timeoutFrom: `{resultCache.${page}-entered-${origin}.value.event.atEpochMs}`,
                    timeoutMs: toTrackBudgetMs(recipes.get(origin)!, `${prefix}-${origin}`)
                });
            }
        }
    });

    it('extends every role\'s run budget by the cell\'s longest step', () => {
        const scenario = toScenario(key);
        const trackBudgetMs = toTrackBudgetMs(scenario.sender, `${prefix}-sender`);

        for (const recipe of [scenario.sender, scenario.receiver, scenario.recipientB]) {
            expect(computeAlmRecipeRunTimeoutMs(recipe, LANE_RECIPE_RUN_MS), recipe.recipeId)
                .toBe(LANE_RECIPE_RUN_MS + trackBudgetMs);
        }
    });

    it(`matches a committed gap NACK numbered ${requestNumber} or later that speaks for the receiver the cue named`, () => {
        const wait = toCommand(toScenario(key).sender, `${prefix}-sender-gap-request-${requestNumber}-for-recipient-b`);

        expect(wait).toMatchObject({
            kind: 'wait',
            match: {
                kind: 'diagnostic',
                topic: 'rallar.browser.alm.outbound_diagnostics',
                contains: '"nackLogicalRecipientPeerId":' +
                    `"{resultCache.alm-rtc-${key}-cues-sender-cue-recipient-b-here-received.value.event.payload.senderId}"`,
                payloadFields: { 'data.kind': 'control-admission', 'data.outcome': 'committed', 'data.nackReason': 'gap' },
                payloadMinimums: { 'data.nackGapRequestNumber': requestNumber }
            }
        });
    });

    it(`admits request ${requestNumber} or a later one for that receiver, never an earlier one or another receiver's`, () => {
        const wait = toCommand(toScenario(key).sender, `${prefix}-sender-gap-request-${requestNumber}-for-recipient-b`);
        const cueId = `alm-rtc-${key}-cues-sender-cue-recipient-b-here-received`;
        const resultCache = {
            [cueId]: {
                commandId: cueId,
                kind: 'wait',
                ok: true,
                status: 'ok',
                value: { event: { payload: { senderId: 'recipient-b-session' } } },
                startedAtEpochMs: 1,
                endedAtEpochMs: 2,
                durationMs: 1
            } satisfies RallarBlackBoxTestResult
        };
        if (wait?.kind !== 'wait') {
            throw new Error('The gap request step must be a wait.');
        }
        const match = resolveWaitMatchResultReferences(wait.match, resultCache).fold(({ reference }) => {
            throw new Error(`Unresolved reference: ${reference}`);
        }, (resolved) => resolved);
        const admits = (number: number, peer: string) => resolveLatestWaitEvent([toGapRequestEvent(number, peer)], match) !== undefined;

        expect(admits(requestNumber, 'recipient-b-session')).toBe(true);
        expect(admits(requestNumber + 1, 'recipient-b-session')).toBe(true);
        expect(admits(requestNumber - 1, 'recipient-b-session')).toBe(false);
        expect(admits(requestNumber + 1, 'peer-session')).toBe(false);
    });

    it(`sends each origin's track with ack ${ack} on a key of its own and reads every handle ${handleState}`, () => {
        const scenario = toScenario(key);
        for (const [role, recipe] of [['sender', scenario.sender], ['receiver', scenario.receiver]] as const) {
            const page = `${prefix}-${role}`;
            const sends = recipe.commands.flatMap((command) =>
                isRallarBlackBoxTestMessagesSendCommand(command) && command.commandId?.startsWith(`${page}-send-`)
                    ? [[command.ack, command.orderingKey, command.seq]]
                    : []
            );
            expect(sends, role).toEqual([1, 2, 3].map((seq) => [ack, `${prefix}:${role}`, seq]));
            for (const index of [1, 2, 3]) {
                expect(toCommand(recipe, `${page}-observe-${handleState}-${index}`), `${role} ${index}`).toBeDefined();
            }
        }
    });

    it('fails the cell when every origin admitted the request from the receiver itself: no renewal was relayed', () => {
        expect(assessRoutes({ key, sender: 'direct', owner: 'direct' })).toEqual([
            `${key}: no origin admitted a gap request numbered ${requestNumber} or later through a relay, so no renewal was relayed.`
        ]);
    });

    it(`passes the cell on a relayed request later than ${requestNumber} and fails it on an earlier one`, () => {
        expect(assessRoutes({ key, sender: 'relayed', owner: 'direct', admittedRequestNumber: requestNumber + 1 }))
            .toEqual([]);
        expect(assessRoutes({ key, sender: 'relayed', owner: 'relayed', admittedRequestNumber: requestNumber - 1 }))
            .toEqual([
                `${key}: no origin admitted a gap request numbered ${requestNumber} or later through a relay, so no renewal was relayed.`
            ]);
    });

    it('passes the cell when one origin admitted the request through a relay, whichever origin it is', () => {
        expect(assessRoutes({ key, sender: 'relayed', owner: 'direct' })).toEqual([]);
        expect(assessRoutes({ key, sender: 'direct', owner: 'relayed' })).toEqual([]);
        expect(assessRoutes({ key, sender: 'relayed', owner: 'relayed' })).toEqual([]);
    });

    it('does not assess a recipe that carries no relayed gap renewal pin', () => {
        const scenario = toScenario(key);
        const { almRelayedGapRenewalOrigins: pin, ...metadata } = scenario.sender.metadata ?? {};

        expect(pin).toEqual(['sender', 'receiver'].map((role) => ({
            role,
            requestNumber,
            waitCommandIds: ROLES.filter((recipient) => recipient !== role)
                .map((recipient) => `${prefix}-${role}-gap-request-${requestNumber}-for-${recipient}`)
        })));
        const participants = [
            toParticipant('sender', { ...scenario.sender, metadata }, { route: 'direct', requestNumber }),
            toParticipant('receiver', scenario.receiver, { route: 'direct', requestNumber })
        ].map((participant) => ({ participant, results: toRecordedResults(participant) }));
        expect(assessAlmRelayedGapRenewal({ sender: participants[0]!, participants })).toEqual([]);
    });

    it('fails a malformed relayed gap renewal pin instead of skipping its check', () => {
        const scenario = toScenario(key);
        const metadata = { ...scenario.sender.metadata, almRelayedGapRenewalOrigins: [{ role: 'sender', requestNumber }] };

        expect(assessRoutes({ key, sender: 'relayed', owner: 'relayed', senderRecipe: { ...scenario.sender, metadata } }))
            .toEqual([`${key}: the relayed gap renewal pin does not name each origin by its role, request number and waits.`]);
    });
});

describe('the three-agent family over rtc with both relayed gap renewal cells', () => {
    it('keeps the three-agent family\'s worst case inside the family\'s limit', () => {
        const cellsMs = CELLS.map(({ key }) => {
            const scenario = toScenario(key);
            const budgetsMs = [scenario.sender, scenario.receiver, scenario.recipientB]
                .map((recipe) => computeAlmRecipeRunTimeoutMs(recipe, LANE_RECIPE_RUN_MS));
            return Math.max(...budgetsMs) + LANE_RESULT_GRACE_MS;
        });

        expect(THREE_AGENT_FAMILY_BEFORE_THE_CELLS_MS + cellsMs[0]! + cellsMs[1]!).toBeLessThan(ALM_LANE_FAMILY_TIMEOUT_MS);
    });
});
