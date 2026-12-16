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
import { BrowserOrderingTrackBreaks } from '@shared-web/browser/messages/browser-ordering-track-breaks.ts';
import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type {
    ALInboundDispatchDisposition,
    ALInboundOrderingSkipReason,
    ALInboundRuntimeDiagnosticsEvent
} from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import {
    recordALInboundOrderingSkips,
    toALInboundOrderingSkips
} from '@shared/alm/inbound/track-break/record-al-inbound-ordering-skips.ts';
import type { ALStorageEvent } from '@shared/alm/storage/al-storage-event.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';
import { computeAlmLaneWorstCaseCellMs, LANE_RECIPE_RUN_MS } from './compute-alm-lane-worst-case-cell-ms.ts';

const RUN_ID = 'run-relayed-gap-renewal';
const ROLES: readonly AlmConformanceRole[] = ['sender', 'receiver', 'recipient-b'];
const ORIGINS: readonly AlmConformanceRole[] = ['sender', 'receiver'];
const SEQS = [1, 2, 3] as const;
/** The receivers give the held send up at most (1 + 2 + 4) s, each interval stretched 1.5 times, after the gap opened. */
const HOLD_BUDGET_MS = (1_000 + 2_000 + 4_000) * 1.5 + 19_500;
const RELEASE_BUDGET_MS = 30_000;
/**
 * The slowest recorded three-agent family over rtc in front of its relayed cells: run 46060486161 took 881 s for the
 * family, of which the two relayed gap renewal cells took 76 s and 94 s; `relayed-loss-repair` did not yet run.
 */
const THREE_AGENT_FAMILY_BEFORE_THE_CELLS_MS = 711_000;
/** Each cell, and the state its origin reads each handle in: the given-up second's, then the first's and third's. */
const CELLS = [
    { key: 'relayed-gap-renewal', requestNumber: 3, ack: 'receiver', givenUpState: 'failed', handleState: 'acknowledged' },
    {
        key: 'relayed-unreceipted-gap-renewal',
        requestNumber: 2,
        ack: 'none',
        givenUpState: 'transport-accepted',
        handleState: 'transport-accepted'
    }
] as const;

type RelayedGapRenewalKey = (typeof CELLS)[number]['key'];

/** Who sent each request an origin admitted: every receiver itself, or a relay for its far receiver. */
type OriginRoute = 'relayed' | 'direct';

/** How an origin's gap request waits recorded: by whom each admitted request was sent, and its number. */
interface OriginRecord {
    readonly route: OriginRoute;
    readonly requestNumber: number;
}

/** The cell as the lane builds it: its spec installs the recording track break listener on every run. */
function toScenario(key: RelayedGapRenewalKey): AlmConformanceScenario & { readonly recipientB: RallarBlackBoxTestRecipe; } {
    const scenario = createAlmConformanceRecipes({ ...toConformanceInput('rtc'), recoveryOwner: 'record' })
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

/** A wait of the origin's hold, whose deadline is the hold budget counted from its third send. */
function isHoldWait(command: RallarBlackBoxTestCommand): boolean {
    return command.kind === 'wait' && command.timeoutFrom?.endsWith('-send-3.endedAtEpochMs}') === true;
}

/**
 * The longest the recipe's commands from `firstId` to `lastId`, both included, can run one after another. The origin's
 * waits during its hold share one budget from its third send, so the range counts that budget once.
 */
function toRangeMs(recipe: RallarBlackBoxTestRecipe, firstId: string, lastId: string): number {
    const ids = toCommandIds(recipe);
    const range = recipe.commands.slice(ids.indexOf(firstId), ids.indexOf(lastId) + 1);
    expect(range.at(-1)?.commandId).toBe(lastId);
    return range
        .filter((command) => !isHoldWait(command))
        .reduce((sum, command) => sum + (command.timeoutMs ?? Number.NaN), HOLD_BUDGET_MS);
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

/** The peer id each role states on the cue channel, as the recorded cue arrivals name it. */
const PEER_IDS: Readonly<Record<AlmConformanceRole, string>> = {
    sender: 'sender-session',
    receiver: 'owner-session',
    'recipient-b': 'recipient-b-session',
    successor: 'successor-session',
    sibling: 'sibling-session',
    'publisher-b': 'publisher-b-session'
};

/** `origin`'s copy of `seq` on its track of the cell `key`, as the page admitted it. */
function toTrackCopy(key: RelayedGapRenewalKey, origin: AlmConformanceRole, seq: number): ALMessage {
    const msg = newALUnicastMessage({
        createdAtEpochMs: 1,
        senderId: PEER_IDS[origin],
        route: { topicId: 'alm.conformance', resourceId: `message-${seq}`, contextId: 'room-alm' },
        toPeerId: PEER_IDS['recipient-b'],
        typeId: 'alm.conformance',
        resource: { seq },
        options: { ttlMs: 60_000 }
    });
    return { ...msg, ordering: { orderingKey: `alm-rtc-${key}:${origin}`, seq, epoch: 0 } };
}

/** The `ordering-skip` the page's runtime states, through the product's own statement, for `origin`'s track. */
function toSkipEvent(
    key: RelayedGapRenewalKey,
    origin: AlmConformanceRole,
    skip: Readonly<{ seqs: readonly number[]; reason: ALInboundOrderingSkipReason; }>
): ALInboundRuntimeDiagnosticsEvent {
    const stated: ALInboundRuntimeDiagnosticsEvent[] = [];
    recordALInboundOrderingSkips((event) => stated.push(event), {
        workerId: 'inbound-worker',
        carrier: 'rtc',
        skips: toALInboundOrderingSkips(toALOrderingTrackKey(toTrackCopy(key, origin, 1))!, skip.seqs, skip.reason)
    });
    return stated[0]!;
}

/** What a page that listens is told of the skip, through the product's own listener set, as its storage port states it. */
function toToldEvent(key: RelayedGapRenewalKey, origin: AlmConformanceRole, skip: ALInboundRuntimeDiagnosticsEvent): ALStorageEvent {
    const stored: ALStorageEvent[] = [];
    const breaks = new BrowserOrderingTrackBreaks({ nowMs: () => 1 });
    breaks.onOrderingTrackBreak(() => {});
    const connect = breaks.bindConnect((event) => stored.push(event));
    connect.onOrderedAdmission(toTrackCopy(key, origin, 1));
    connect.toDiagnosticsSink(() => {})(skip);
    return stored[0]!;
}

function toDiagnosticEvent(topic: string, data: object): RallarBlackBoxTestEvent {
    return { eventId: `${topic}-${JSON.stringify(data)}`, kind: 'diagnostic', topic, atEpochMs: 1, payload: { data } };
}

/** `page`'s wait `name`, its references to the peer ids each role stated on the cue channel resolved. */
function toResolvedMatch(key: RelayedGapRenewalKey, page: AlmConformanceRole, name: string) {
    const recipe = toOriginOrMemberRecipe(toScenario(key), page);
    const wait = toCommand(recipe, `alm-rtc-${key}-${page}-${name}`);
    if (wait?.kind !== 'wait') {
        throw new Error(`${page} has no wait ${name}.`);
    }
    const resultCache = Object.fromEntries(
        toOtherRoles(page).map((role) => {
            const commandId = `alm-rtc-${key}-cues-${page}-cue-${role}-here-received`;
            return [
                commandId,
                {
                    commandId,
                    kind: 'wait',
                    ok: true,
                    status: 'ok',
                    value: { event: { payload: { senderId: PEER_IDS[role] } } },
                    startedAtEpochMs: 1,
                    endedAtEpochMs: 2,
                    durationMs: 1
                } satisfies RallarBlackBoxTestResult
            ];
        })
    );
    return resolveWaitMatchResultReferences(wait.match, resultCache).fold(({ reference }) => {
        throw new Error(`Unresolved reference: ${reference}`);
    }, (resolved) => resolved);
}

function toOriginOrMemberRecipe(scenario: ReturnType<typeof toScenario>, role: AlmConformanceRole): RallarBlackBoxTestRecipe {
    return role === 'sender' ? scenario.sender : role === 'receiver' ? scenario.receiver : scenario.recipientB;
}

/** Each page that receives `origin`'s track. */
function toTrackReceivers(origin: AlmConformanceRole): readonly AlmConformanceRole[] {
    return toOtherRoles(origin);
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

describe.each(CELLS)('the $key cell', ({ key, requestNumber, ack, givenUpState, handleState }) => {
    const prefix = `alm-rtc-${key}`;
    /** The state each handle is read in, by sequence. */
    const handleStates = [handleState, givenUpState, handleState];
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
        const failedAt = `${prefix}-sender-observe-${givenUpState}-2`;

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

    it.each(ORIGINS)('has every receiver of the %s track wait for its own give-up of the second send alone, then cue it', (origin) => {
        for (const page of toTrackReceivers(origin)) {
            const match = toResolvedMatch(key, page, `gave-up-2-${origin}`);
            const matches = (event: ALInboundRuntimeDiagnosticsEvent) =>
                resolveLatestWaitEvent([toDiagnosticEvent('rallar.browser.alm.inbound_diagnostics', event)], match) !== undefined;
            const recipe = toOriginOrMemberRecipe(toScenario(key), page);
            const ids = toCommandIds(recipe);

            expect(matches(toSkipEvent(key, origin, { seqs: [2], reason: 'gave-up' })), page).toBe(true);
            expect(matches(toSkipEvent(key, origin, { seqs: [2, 3], reason: 'gave-up' })), page).toBe(false);
            expect(matches(toSkipEvent(key, origin, { seqs: [3], reason: 'gave-up' })), page).toBe(false);
            expect(matches(toSkipEvent(key, origin, { seqs: [2], reason: 'held-message-expired' })), page).toBe(false);
            expect(matches(toSkipEvent(key, toOtherRoles(origin).find((role) => ORIGINS.includes(role))!, { seqs: [2], reason: 'gave-up' })), page)
                .toBe(false);
            expect(ids.indexOf(`alm-rtc-${key}-cues-${page}-cue-${page}-gave-up-${origin}`), page)
                .toBeGreaterThan(ids.indexOf(`alm-rtc-${key}-${page}-gave-up-2-${origin}`));
        }
    });

    it.each(ORIGINS)('has each page that listens for track breaks, the owner and recipient-b, told of the %s track\'s skip', (origin) => {
        const skip = toSkipEvent(key, origin, { seqs: [2], reason: 'gave-up' });
        for (const page of toTrackReceivers(origin)) {
            const recipe = toOriginOrMemberRecipe(toScenario(key), page);
            const ids = toCommandIds(recipe);
            if (page === 'sender') {
                expect(toCommand(recipe, `alm-rtc-${key}-${page}-told-gave-up-2-${origin}`), page).toBeUndefined();
                continue;
            }
            const match = toResolvedMatch(key, page, `told-gave-up-2-${origin}`);
            const told = (event: ALStorageEvent) => resolveLatestWaitEvent([toDiagnosticEvent('rallar.browser.alm.storage', event)], match) !== undefined;

            expect(told(toToldEvent(key, origin, skip)), page).toBe(true);
            expect(told(toToldEvent(key, origin, toSkipEvent(key, origin, { seqs: [3], reason: 'gave-up' }))), page).toBe(false);
            expect(told(toToldEvent(key, origin, toSkipEvent(key, origin, { seqs: [2], reason: 'held-message-replaced' }))), page)
                .toBe(false);
            expect(ids.indexOf(`alm-rtc-${key}-${page}-told-gave-up-2-${origin}`), page)
                .toBe(ids.indexOf(`alm-rtc-${key}-${page}-gave-up-2-${origin}`) + 1);
        }
    });

    it('records track breaks on the owner\'s and recipient-b\'s connects alone, as the lane installs its listener', () => {
        const scenario = toScenario(key);
        const records = (recipe: RallarBlackBoxTestRecipe) =>
            recipe.commands.some((command) => command.kind === 'rtc.connect' && JSON.stringify(command).includes('"recoveryOwner":"record"'));

        expect([scenario.sender, scenario.receiver, scenario.recipientB].map(records)).toEqual([false, true, true]);
    });

    it('bounds recipient-b\'s give-up waits from its entry into each track by that track\'s budget', () => {
        const scenario = toScenario(key);
        for (const origin of ORIGINS) {
            const page = `${prefix}-recipient-b`;

            expect(toCommand(scenario.recipientB, `${page}-gave-up-2-${origin}`), origin).toMatchObject({
                timeoutFrom: `{resultCache.${page}-entered-${origin}.value.event.atEpochMs}`,
                timeoutMs: toTrackBudgetMs(toOriginOrMemberRecipe(scenario, origin), `${prefix}-${origin}`)
            });
        }
    });

    it('proves no page receives the released second: its count stays put once every origin it hears read its handles', () => {
        const scenario = toScenario(key);
        for (const page of ROLES) {
            const recipe = toOriginOrMemberRecipe(scenario, page);
            const ids = toCommandIds(recipe);
            const origins = ORIGINS.filter((origin) => origin !== page);
            const count = 2 * origins.length;
            const reads = origins.map((origin) => ids.indexOf(`alm-rtc-${key}-cues-${page}-cue-${origin}-read-received`));

            expect(toCommand(recipe, `${prefix}-${page}-received-${count}`), page).toMatchObject({ count, absent: false });
            expect(toCommand(recipe, `${prefix}-${page}-received-${count + 1}`), page).toMatchObject({ count: count + 1, absent: true });
            expect(Math.min(...reads), page).toBeGreaterThan(ids.indexOf(`${prefix}-${page}-received-${count}`));
            expect(ids.indexOf(`${prefix}-${page}-received-${count + 1}`), page).toBe(Math.max(...reads) + 1);
        }
    });

    it('exempts the cell from the skip guard over rtc, where every receiver gives the second up by design', () => {
        const scenario = toScenario(key);

        for (const recipe of [scenario.receiver, scenario.recipientB]) {
            expect(toCommandIds(recipe).some((id) => id.endsWith('-assert-none-skipped')), recipe.recipeId).toBe(false);
        }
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

    it(`holds each origin's second send past request ${requestNumber} from both receivers until both cued they gave it up`, () => {
        const scenario = toScenario(key);
        for (const [role, recipe] of toOriginRecipes(scenario)) {
            const ids = toCommandIds(recipe);
            const page = `${prefix}-${role}`;
            const cues = `alm-rtc-${key}-cues-${role}`;
            const requests = toOtherRoles(role).map((recipient) => ids.indexOf(`${page}-gap-request-${requestNumber}-for-${recipient}`));
            const gaveUp = toOtherRoles(role).map((recipient) => ids.indexOf(`${cues}-cue-${recipient}-gave-up-${role}-received`));
            const releases = ids.flatMap((id, index) => id.startsWith(`${page}-release-message-2`) ? [index] : []);

            expect(ids.indexOf(`${page}-hold-message-2-rtc`)).toBeLessThan(ids.indexOf(`${page}-send-3`));
            expect(requests.every((index) => index > ids.indexOf(`${page}-send-3`)), role).toBe(true);
            expect(Math.min(...gaveUp), role).toBeGreaterThan(Math.max(...requests));
            expect(releases, role).toEqual([Math.max(...gaveUp) + 1]);
        }
    });

    it('gives every wait of an origin\'s hold one budget counted from its third send', () => {
        const scenario = toScenario(key);
        for (const [role, recipe] of toOriginRecipes(scenario)) {
            const page = `${prefix}-${role}`;
            const cues = `alm-rtc-${key}-cues-${role}`;
            const waits = [
                ...toOtherRoles(role).map((recipient) => toCommand(recipe, `${page}-gap-request-${requestNumber}-for-${recipient}`)),
                toCommand(recipe, `${page}-gave-up-2-${ORIGINS.find((origin) => origin !== role)}`),
                ...toOtherRoles(role).map((recipient) => toCommand(recipe, `${cues}-cue-${recipient}-gave-up-${role}-received`))
            ];

            expect(waits, role).toEqual(waits.map(() =>
                expect.objectContaining({
                    timeoutMs: HOLD_BUDGET_MS,
                    timeoutFrom: `{resultCache.${page}-send-3.endedAtEpochMs}`
                })
            ));
            expect(recipe.commands.filter(isHoldWait), role).toEqual(waits);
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
            const lifetimeMs = toRangeMs(recipe, `${page}-send-2`, `${page}-observe-${givenUpState}-2`);
            const sends = SEQS.map((seq) => toCommand(recipe, `${page}-send-${seq}`));

            expect(sends, role).toEqual(SEQS.map(() => expect.objectContaining({ kind: 'messages.send', timeoutMs: 10_000, ttlMs: lifetimeMs })));
        }
    });

    it('reads the held send\'s handle within the release budget and the others within the ordinary one', () => {
        const scenario = toScenario(key);
        for (const [role, recipe] of toOriginRecipes(scenario)) {
            const page = `${prefix}-${role}`;

            expect(SEQS.map((seq) => toCommand(recipe, `${page}-observe-${handleStates[seq - 1]}-${seq}`)?.timeoutMs), role)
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

    it('extends every role\'s run budget by the cell\'s longest step, the longer of the two tracks\' budgets', () => {
        const scenario = toScenario(key);
        const trackBudgetMs = Math.max(...toOriginRecipes(scenario).map(([role, recipe]) => toTrackBudgetMs(recipe, `${prefix}-${role}`)));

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

    it(`reads the given-up second's handle ${givenUpState}${ack === 'receiver' ? ' with its receipt exhausted' : ''}`, () => {
        const scenario = toScenario(key);
        for (const [role, recipe] of toOriginRecipes(scenario)) {
            const page = `${prefix}-${role}`;
            const ids = toCommandIds(recipe);
            const read = ids.indexOf(`${page}-observe-${givenUpState}-2`);

            expect(read, role).toBeGreaterThan(ids.indexOf(`${page}-release-message-2-rtc`));
            expect(toCommand(recipe, ids[read + 1]!), role).toMatchObject(
                ack === 'receiver'
                    ? {
                        kind: 'assert',
                        source: `resultCache.${page}-observe-failed-2.value.failure.kind`,
                        operator: 'equals',
                        expected: 'receipt-exhausted'
                    }
                    : {
                        kind: 'assert',
                        source: `resultCache.${page}-observe-transport-accepted-2.value.state`,
                        operator: 'matches',
                        expected: '^(transport-accepted|acknowledged)$'
                    }
            );
        }
    });

    it(`sends each origin's track with ack ${ack} on a key of its own and reads the first and third handles ${handleState}`, () => {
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
                expect(toCommand(recipe, `${page}-observe-${handleStates[index - 1]}-${index}`), `${role} ${index}`).toBeDefined();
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

describe('the three-agent family over rtc with its relayed cells', () => {
    it('keeps the family\'s worst case, each relayed cell failed and waited out, inside the family\'s limit', () => {
        // In a shuffled order any cell may be followed by another, so each counts the wait it leaves.
        const cellsMs = ['relayed-gap-renewal', 'relayed-unreceipted-gap-renewal', 'relayed-loss-repair'].map((key) => {
            const scenario = createAlmConformanceRecipes({ ...toConformanceInput('rtc'), recoveryOwner: 'record' })
                .find((candidate) => candidate.scenarioKey === key);
            if (scenario?.recipientB === undefined) {
                throw new Error(`The generated ${key} scenario must declare recipient-b.`);
            }
            return computeAlmLaneWorstCaseCellMs([scenario.sender, scenario.receiver, scenario.recipientB]);
        });

        expect(cellsMs.reduce((sumMs, cellMs) => sumMs + cellMs, THREE_AGENT_FAMILY_BEFORE_THE_CELLS_MS))
            .toBeLessThan(ALM_LANE_FAMILY_TIMEOUT_MS);
    });
});
