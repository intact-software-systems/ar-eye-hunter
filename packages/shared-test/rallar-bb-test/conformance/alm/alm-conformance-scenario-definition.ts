import type { RallarBlackBoxDistributedGroupRef } from '../../distributed-run.ts';
import type { RallarBlackBoxTestCommand } from '../../rallar-black-box-test-contracts.ts';

import type { AlmConformanceCarrier } from './alm-conformance-carriers.ts';
import type { AlmConformanceReceiptRoles } from './alm-conformance-receipt-commands.ts';
import type { AlmConformancePrincipalRole, AlmConformanceRole } from './alm-conformance-roles.ts';
import type { AlmReloadCheckpoint } from './alm-reload-pair.ts';

export interface CreateAlmConformanceRecipesInput {
    readonly group: RallarBlackBoxDistributedGroupRef;
    readonly carrier: AlmConformanceCarrier;
    readonly typeId: string;
    readonly senderConnection: string;
    /** Every recipient role's recipe uses it; each agent names its own connections, so recipients share the label. */
    readonly receiverConnection: string;
    readonly deadlineMs: number;
    /** The lane families whose scenarios the call creates; a caller that runs no family creates none of its cells. */
    readonly laneFamilies: readonly AlmConformanceLaneFamily[];
    /**
     * The principal each role signs in as, which a step names as `{principal:<role>}` and creation substitutes. The lane
     * passes its opened agents' client ids; a caller whose agents are not known when it creates passes `{}`, and creation
     * makes no scenario whose `principalRoles` it does not resolve.
     */
    readonly principalIdsByRole: Readonly<Partial<Record<AlmConformanceRole, string>>>;
    /**
     * Absent, no connect records track breaks and no cell waits for one: the hosted combined recipe shares one connect
     * across its cells, so it records none. `record` installs the harness's recording track break listener on each
     * recipient's connect and lets `ordering-resync` wait for the resynchronization it was told.
     */
    readonly trackBreakListener?: 'record';
    /**
     * Absent, no cell's roles meet before its body: the hosted combined recipe orders its blocks with barriers of its
     * own, and a caller without a started distributed run has no participants to meet.
     */
    readonly cellSettle?: AlmCellBarrieredSettle;
}

/**
 * Every role but the successor settles its cell's room between its prologue and its body, at the cell's `connected`,
 * `formation-settled` and `armed` barriers.
 */
export interface AlmCellBarrieredSettle {
    readonly kind: 'barriered';
    /**
     * The overlap the API server states in `/api/config`, read by the lane before it creates its cells: the settle of a
     * cell that reshapes its room waits out the forwarding window it bounds.
     */
    readonly rtcReplacedLayoutOverlapMs: number;
}

/**
 * A point of a barriered cell's body after which a page in the room must admit a frame that another role sends at a
 * room state the body just changed. The page that made the change, or that the change re-planned the room around,
 * holds the new state first, so its next send names a floor a page that has not applied that state yet refuses
 * `not-yet-in-sync` over RTC and admits only once it refreshed. No cell's claim may rest on that refresh, so the lane
 * re-settles the room here (`toAlmCellResettledRest`): every settle role meets at `<name>-changed`; after a re-plan the
 * room's owner polls until the room settled and every role meets at `<name>-settled`; every page reads the room's
 * head and waits until it applied it, and every role meets at `<name>-applied` before it runs its next step. A cell
 * created without a barriered settle runs none of it.
 *
 * The role that makes the change arrives only once the server's snapshot holds it, so the owner's formation poll
 * judges the room the change left and every head read after it is at or past the change, never the head the start
 * settle's wait already matched. A write's command returns once its AppInbox entry committed: an appointment and a
 * grant each advance the group's revision in that commit. A lane connect, a reload's restored reconnect included, joins
 * the cell's room and returns only once the room's snapshot lists the page's new presence: a presence commits before
 * its summary, which is what advances `presenceRevision` and mints the re-plan. A product socket's reopen re-asserts
 * the presence after it returns, so its role arrives after a poll that the room's snapshot names the new socket.
 */
export interface AlmCellResettle {
    /** Names the re-settle's barriers and commands, unique within the cell. */
    readonly name: string;
    /**
     * `write`: one group write that is no input of the room's RTC plan, such as a grant, so it re-plans nothing.
     * `replan`: a change of a planning input, which can re-plan the room's layout: a reconnect, a product socket's
     * reopen or a reload changes its sessions, an appointment its leader.
     */
    readonly change: 'write' | 'replan';
    /**
     * The step of each role's body its arrival at `<name>-changed` follows: for the role that makes the change, the
     * change itself or the poll that proves the server's snapshot holds it; for another role, the last step the change
     * waits for or that must precede it. A role not named arrives right after its previous barrier.
     */
    readonly after: Readonly<Partial<Record<AlmConformanceRole, string>>>;
    /**
     * Absent when every settle role takes part. Otherwise the role whose page left the room with the change, such as a
     * sibling that closed its product socket: its page applies no state the room moves on to, so it meets at none of
     * the re-settle's barriers and runs none of its commands, and it names no step in `after`. The room's owner, which
     * runs the formation poll, never departs.
     */
    readonly departed?: AlmConformanceRole;
}

export type AlmConformanceScenarioId =
    | 'backpressure-deferred'
    | 'backpressure-hands-over'
    | 'backpressure-refused'
    | 'bounded-rejection'
    | 'buffered-track-drains'
    | 'capacity'
    | 'capacity-age'
    | 'capacity-tracks'
    | 'checkpoint-lag'
    | 'checkpoint-recovery'
    | 'churn-bounded-tracks'
    | 'claim-expires-reclaims'
    | 'claim-first-wins'
    | 'claim-refused-on-rtc'
    | 'cross-carrier-duplicate'
    | 'deadline-expiry'
    | 'delivery-baseline'
    | 'delivery-lifecycle'
    | 'delivery-reload'
    | 'durable-opt-in'
    | 'durable-takeover'
    | 'edge-order-audiences'
    | 'edge-order-jitter-stream'
    | 'edge-order-late-join'
    | 'edge-order-live-stream'
    | 'edge-order-loss-stream'
    | 'edge-order-reload'
    | 'edge-order-stream'
    | 'edge-order-supersedence'
    | 'edge-order-unretried-loss-stream'
    | 'fallback-within-deadline'
    | 'fenced-catch-up'
    | 'fenced-delivery'
    | 'fenced-rejection'
    | 'fixed-list-delivery'
    | 'flush-on-hide'
    | 'granted-rtc-delivered'
    | 'granted-rtc-edge-order-stream'
    | 'granted-rtc-forged-sender'
    | 'granted-rtc-list-delivered'
    | 'granted-rtc-list-lane-roles'
    | 'granted-rtc-list-non-holder'
    | 'granted-rtc-missing-proof'
    | 'granted-rtc-not-subscribed'
    | 'granted-rtc-ordered-relay'
    | 'granted-rtc-principal-delivered'
    | 'granted-rtc-publish-refused'
    | 'granted-rtc-receipted-delivered'
    | 'granted-rtc-relay-only'
    | 'granted-rtc-revoked-publisher'
    | 'granted-rtc-unicast-delivered'
    | 'granted-topic-send-without-grant'
    | 'hand-over-frozen-unsubscribed'
    | 'hand-over-late-joiner'
    | 'hand-over-left-out'
    | 'hand-over-mid-stream'
    | 'hand-over-reload'
    | 'hand-over-reload-checkpoint'
    | 'hand-over-track-order'
    | 'hand-over-ws-leg-reorder'
    | 'leader-confirms'
    | 'live-publication-on-outbox-topic'
    | 'payload-over-declared-topic-limit'
    | 'room-scoped-send-without-room'
    | 'leader-outside-list'
    | 'left-sender-own-refusal'
    | 'lost-stream-start'
    | 'lost-stream-start-bounded'
    | 'no-fallback-after-deadline'
    | 'no-leader-refused'
    | 'not-yet-in-sync'
    | 'ordered-track-rate'
    | 'ordering-gap-repair'
    | 'ordering-resync'
    | 'own-share-under-inbound'
    | 'paced-cancel'
    | 'paced-capacity'
    | 'paced-expiry'
    | 'paced-fairness'
    | 'paced-isolation-lists'
    | 'paced-isolation-resources'
    | 'paced-latest'
    | 'paced-newest-n'
    | 'principal-delivery'
    | 'receipt-exhausted-fallback'
    | 'repair-exhausted'
    | 'receipted-audience'
    | 'receipted-relay-path'
    | 'relayed-gap-renewal'
    | 'relayed-loss-repair'
    | 'relayed-unreceipted-gap-renewal'
    | 'reply-correlated'
    | 'reply-first-wins'
    | 'reply-timeout-late'
    | 'reply-undelivered'
    | 'room-less-unicast-receipt'
    | 'room-rtc-forged-ordered-sequence'
    | 'room-rtc-forged-sender'
    | 'room-rtc-missing-proof'
    | 'seeded-jitter-stream'
    | 'seeded-loss-stream'
    | 'seeded-loss-unreceipted-stream'
    | 'server-command'
    | 'server-command-refused-at-call'
    | 'server-ordered-entry'
    | 'server-originated'
    | 'storage-unavailable'
    | 'subscription-delivery'
    | 'subscription-ordered-entry'
    | 'subscription-ordered-omission'
    | 'subscription-ordered-reconnect'
    | 'subscription-revoke-disconnected'
    | 'subscription-successor'
    | 'subscription-token-count'
    | 'unicast-fallback'
    | 'volatile-default'
    | 'world-routing'
    | 'ws-unicast-receipt';

export const ALM_CONFORMANCE_TAGS = ['smoke', 'full'] as const;

export type AlmConformanceTag = typeof ALM_CONFORMANCE_TAGS[number];

/**
 * How the lane ends a same-context owner page before its successor owns the session: closed, or through a lifecycle
 * flush and a renderer crash, which runs no `pagehide` listener and no later timer, so the successor restores only what
 * the page saved before the crash.
 */
export type AlmConformanceOwnerEnd = 'close' | 'flush-and-crash';

/**
 * What a cell does to its room's topology: `kept` leaves the room's default, `reshaped` writes the room's topology config
 * during the cell and resets it at the cell's end, so a cell that keeps the default must not follow it in a shared room.
 */
export type AlmConformanceRoomTopology = 'kept' | 'reshaped';

/**
 * Where a cell runs: `family`, the room its family's cells share; `own`, a room of its own. A cell needs its own room
 * when one of its waits reads something an earlier cell would leave in a shared room: `subscription-ordered-reconnect`'s
 * sibling-left wait counts the room's `activeSessionCount`, which a session an earlier cell left in the room would raise.
 */
export type AlmConformanceCellRoom = 'family' | 'own';

/**
 * A connect's `RallarMessageSelector`, which this browser-loaded catalog cannot import: the topic its lanes subscribe.
 * `granted` names the room channel the page opens on that topic, which `messages.subscribe` elects; absent, members.
 */
export interface AlmConformanceMessageSelector {
    readonly topicId: string;
    readonly access?: 'granted';
}

/**
 * What `grantee`'s principal holds on the granted topic when the cell's body starts, whatever an earlier cell left: the
 * room owner writes it once every role is a member. A principal that no start grant names for a role of the cell
 * makes the cell uncreatable.
 */
export interface AlmConformanceStartGrant {
    readonly grantee: AlmConformancePrincipalRole;
    readonly publish: boolean;
    readonly subscribe: boolean;
}

/**
 * A cell's messages. Without a `messageSelector`, each connect subscribes the scenario's own typed channel; with one,
 * every connect subscribes its lanes to that topic instead, so its pages hear the server's own publications there.
 * Exactly when the topic is granted, the cell also declares the permissions it starts from. A cell that does not grant
 * its topic may declare that its typed channel publishes and listens on the world topic; absent, it uses the room topic.
 * A cell of either kind may declare its typed channels edge-ordered: every connect of the cell then opens its
 * channels with `order: 'edge'`, the granted topic's and the one its cues ride among them, so each page numbers its
 * sends and sorts each sender's stream before it records an arrival.
 */
export type AlmConformanceMessages =
    | {
        readonly messageSelector?: AlmConformanceMessageSelector & { readonly access?: undefined; };
        readonly startGrants?: undefined;
        readonly topic?: 'world';
        readonly order?: 'edge';
    }
    | {
        readonly messageSelector: AlmConformanceMessageSelector & { readonly access: 'granted'; };
        readonly startGrants: readonly AlmConformanceStartGrant[];
        readonly topic?: undefined;
        readonly order?: 'edge';
    };

/** How a scenario's waiting connect judges readiness: the count of its ready RTC peers that settles the connect. */
export interface AlmConformanceConnect {
    readonly minReadyPeers: number;
}

/**
 * The ordered track rate a cell's producing pages send at: `raised`, a figure no lane cell reaches; `shipped`, the
 * product's. A lane page keeps its session from cell to cell and a session reads its figure once, so each named role's
 * prologue closes the page and connects at the figure, before the cell's `connected` barrier.
 */
export interface AlmConformanceOrderedTrackRate {
    readonly figure: AlmConformanceOrderedTrackRateFigure;
    readonly roles: readonly AlmConformanceRole[];
}

export type AlmConformanceOrderedTrackRateFigure = 'raised' | 'shipped';

/** A hop-ordered cell's track: `skipsOn` names the carriers on which the cell gives a message up by design. */
export interface AlmConformanceHopOrdering {
    readonly skipsOn: readonly AlmConformanceCarrier[];
}

/**
 * A step of `role`'s recipe, named as a step names its commands, after which the lane starts a recipe it holds back.
 */
export interface AlmConformanceRecipeGate {
    readonly role: AlmConformanceRole;
    readonly commandName: string;
}

/**
 * A further recipe of `role`, which the lane starts on that role's agent, on its open connection, once the role's
 * first recipe ended and the gate passed: how a page that hears no cue, such as one whose socket is closed, waits for
 * another role's step.
 */
export interface AlmConformanceContinuationDefinition {
    readonly role: AlmConformanceRole;
    readonly gate: AlmConformanceRecipeGate;
    readonly toCommands: (step: AlmConformanceStepInput) => readonly RallarBlackBoxTestCommand[];
}

export interface AlmConformanceStepInput {
    readonly input: CreateAlmConformanceRecipesInput;
    readonly scenarioId: AlmConformanceScenarioId;
    readonly scenarioKey: string;
    readonly role: AlmConformanceRole;
    /** Every role the scenario declares, which decides how many ready peers each connect waits for. */
    readonly roles: readonly AlmConformanceRole[];
    /** The definition's messages: the selector every connect carries, and a granted topic's start grants. */
    readonly messages: AlmConformanceMessages;
    /** The definition's connect readiness; undefined waits for every other peer. */
    readonly connect: AlmConformanceConnect | undefined;
}

export interface AlmConformanceMessageStepInput extends AlmConformanceStepInput {
    readonly index: number;
}

/**
 * The addressed sends run on their own two agents, so the baseline cell keeps its wall time. A `same-context`
 * scenario runs its sender and its successor as two pages of one browser context, which only the Playwright lane has.
 * A `same-principal` scenario signs the sender's user in a second time on an agent of its own. A `four-role` scenario
 * adds a second producer of a third principal to those three.
 */
export const ALM_CONFORMANCE_LANE_FAMILIES = [
    'two-agent',
    'addressed',
    'three-agent',
    'same-context',
    'same-principal',
    'four-role'
] as const;

export type AlmConformanceLaneFamily = typeof ALM_CONFORMANCE_LANE_FAMILIES[number];

/**
 * Every track of a cell that loses a send at its origin and a forward at a relay, by the names of the commands the
 * identity assessment reads after the run on each page.
 */
export interface AlmConformanceRelayedLoss {
    readonly tracks: readonly AlmConformanceRelayedLossTrack[];
}

export interface AlmConformanceRelayedLossTrack {
    readonly origin: AlmConformanceRole;
    /** The origin's sends, in sequence order from 1; each result names its message id. */
    readonly sends: readonly string[];
    /** The origin's arm and release of the loss of its own frame of `seq`. */
    readonly originLoss: { readonly seq: number; readonly loss: AlmConformanceArmedLoss; };
    /** Each other page's arm and release of the loss of its forward of `seq`. */
    readonly relayLoss: {
        readonly seq: number;
        readonly losses: readonly (AlmConformanceArmedLoss & { readonly role: AlmConformanceRole; })[];
    };
    /** The origin's read of each lost send's handle. */
    readonly handles: readonly { readonly seq: number; readonly name: string; }[];
    /** The origin's record, one group for each lost send, of the repair it stored. */
    readonly record: string;
    /** Each other page's read of its arrivals and its record, one group for each lost send, of its give-up. */
    readonly receivers: readonly {
        readonly role: AlmConformanceRole;
        readonly received: string;
        readonly record: string;
    }[];
}

/**
 * A one-frame loss a page arms and later releases under one fault id. Both results read the page's count of rewrites
 * under that id so far, so the loss acted when the release reads more than the arm did.
 */
export interface AlmConformanceArmedLoss {
    readonly arm: string;
    readonly release: string;
}

/** The handle read each of `roles` runs as `resultName`. */
export interface AlmConformanceEitherEndRead {
    readonly roles: readonly AlmConformanceRole[];
    readonly resultName: string;
}

/**
 * How a family's pages hold their sessions from cell to cell: `opened`, each page connects for each cell; `chained`, a
 * same-context cell's successor page takes its owner page's session into the next cell and the receiver page stays
 * connected, so the family's cells share the family's room whatever the lane asks.
 */
export const ALM_CONFORMANCE_FAMILY_SESSIONS: Readonly<Record<AlmConformanceLaneFamily, 'opened' | 'chained'>> = {
    'two-agent': 'opened',
    addressed: 'opened',
    'three-agent': 'opened',
    'same-context': 'chained',
    'same-principal': 'opened',
    'four-role': 'opened'
};

export type AlmConformanceScenarioDefinition = AlmConformanceScenarioCore & AlmConformanceMessages;

interface AlmConformanceScenarioCore {
    readonly scenarioId: AlmConformanceScenarioId;
    readonly scenarioKey: string;
    readonly tags: readonly AlmConformanceTag[];
    readonly carriers: readonly AlmConformanceCarrier[];
    /**
     * Every scenario declares the sender and the receiver; a three-agent scenario adds `recipient-b`, a same-context
     * scenario adds `successor`, a same-principal scenario adds `sibling`, a four-role scenario adds `publisher-b` and
     * `sibling`.
     */
    readonly roles: readonly AlmConformanceRole[];
    /**
     * The lane test that runs it: `three-agent` exactly when `roles` declares `recipient-b`, `same-context` exactly
     * when it declares `successor`, `four-role` exactly when it declares `publisher-b`, and `same-principal` exactly
     * when it declares `sibling` without `publisher-b`.
     */
    readonly laneFamily: AlmConformanceLaneFamily;
    /**
     * Absent, a connect that waits for ready peers waits for every other peer of the scenario. A scenario whose overlay
     * gives a connect fewer next hops, such as a path whose leaf has one, names the count instead.
     */
    readonly connect?: AlmConformanceConnect;
    /**
     * Absent, every page connects at the figure its session already holds. A cell whose producers send past the shipped
     * ordered track rate by design names them with `raised` (ruling 6); a cell that proves the shipped rate, `shipped`.
     */
    readonly orderedTrackRate?: AlmConformanceOrderedTrackRate;
    /**
     * Set on a cell whose recipients receive a hop-ordered track. Each recipient then reads its page's skipped count
     * before its commands and proves it unchanged after them, so the cell cannot pass with a message its receiver gave
     * up (D1109). Absent, the cell orders no track by hop and no recipient is guarded.
     */
    readonly hopOrdering?: AlmConformanceHopOrdering;
    /**
     * Absent when no step names a principal. Otherwise every role a step names as `{principal:<role>}`: creation makes
     * the scenario only when `principalIdsByRole` resolves each of them.
     */
    readonly principalRoles?: readonly AlmConformanceRole[];
    /** Called once per producer page: the sender, the successor and `publisher-b` a scenario declares. */
    readonly toSenderCommands: (sender: AlmConformanceStepInput) => readonly RallarBlackBoxTestCommand[];
    /** Called once per recipient role the scenario declares; the step's role tells the recipients apart. */
    readonly toRecipientCommands: (recipient: AlmConformanceStepInput) => readonly RallarBlackBoxTestCommand[];
    /**
     * Absent when the sender pins no receipt identity. Otherwise the recipient roles the receipt of its first send
     * confirms and leaves unconfirmed, which the identity assessment joins to their sessions after the run.
     */
    readonly toReceiptRoles?: (carrier: AlmConformanceCarrier) => AlmConformanceReceiptRoles;
    /**
     * Absent when the cell needs no relayed send. Otherwise the roles whose first sends the identity assessment reads
     * after the run: at least one of them must have reached both of its recipients through one hop.
     */
    readonly relayedReceiptOrigins?: readonly AlmConformanceRole[];
    /**
     * Absent when the cell needs no relayed gap renewal. Otherwise the lowest gap request number a relay must have
     * forwarded: the identity assessment reads every page's record of the forwards it relayed after the run.
     */
    readonly relayedGapRenewalRequestNumber?: number;
    /**
     * Absent when the cell injects no relay loss. Otherwise its tracks' losses, handles and records, which the identity
     * assessment judges after the run (`assessAlmRelayedLoss`).
     */
    readonly relayedLoss?: AlmConformanceRelayedLoss;
    /**
     * Absent when no receipt of a relayed gap renewal may end either way. Otherwise the handle read, on each of its
     * roles, that the identity assessment accepts only `acknowledged`, or `failed` with `receipt-exhausted` alone.
     */
    readonly relayedGapRenewalEitherEndRead?: AlmConformanceEitherEndRead;
    /**
     * Absent when the body changes the room before no other page must admit a frame. Otherwise the cell's mid-body
     * re-settles, in the order its body reaches them.
     */
    readonly resettles?: readonly AlmCellResettle[];
    /** Absent when the sender keeps its page. Otherwise the sync points both roles carry around its one reload. */
    readonly toReloadCheckpoint?: (step: AlmConformanceStepInput) => AlmReloadCheckpoint;
    /** Absent when the successor starts once the owner page ended; otherwise the owner's step it starts after. */
    readonly successorGate?: AlmConformanceRecipeGate;
    /** Absent, the lane closes a same-context owner page; otherwise how it ends that page. */
    readonly ownerEnd?: AlmConformanceOwnerEnd;
    /**
     * Absent, the cell keeps its room's default topology. `reshaped` when a step writes the room's topology config: the
     * lane plan then runs the cell after every cell that keeps it, in a room the family shares.
     */
    readonly roomTopology?: Extract<AlmConformanceRoomTopology, 'reshaped'>;
    /** Absent, the cell runs in its family's room; `own` when it needs a room of its own (`AlmConformanceCellRoom`). */
    readonly room?: Extract<AlmConformanceCellRoom, 'own'>;
    /**
     * Absent when no receipt is judged against one role. Otherwise the role none of the sender's receipts may confirm,
     * which the lane reads from the sender recipe's metadata after the run.
     */
    readonly unconfirmedReceiptRole?: AlmConformanceRole;
    /** Absent when every role runs one recipe; otherwise one role's later steps, which wait for another role. */
    readonly continuation?: AlmConformanceContinuationDefinition;
    /**
     * Absent when each role's recipe runs within the lane's ordinary recipe budget. Otherwise the whole budget of the
     * cell's longest step, which every role's recipe metadata states (`toAlmRecipeRunExtensionMetadata`) and the lane
     * adds on top of the ordinary budget.
     */
    readonly toRecipeRunExtensionMs?: (step: AlmConformanceStepInput) => number;
}

export const SMOKE_TAGS: readonly AlmConformanceTag[] = ['smoke', 'full'];
export const FULL_TAGS: readonly AlmConformanceTag[] = ['full'];
