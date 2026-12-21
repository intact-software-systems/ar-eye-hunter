import { RALLAR_NOT_CONNECTED_MESSAGE } from '../../../packages/shared-web/browser/connection/browser-transport-runtime.ts';
import type { RallarPageReloadSignal } from '../../../packages/shared-web/browser/page-reload/rallar-page-reload-facade.ts';
import type { ALDeliveryFailure } from '../../../packages/shared/alm/delivery/al-delivery-failure.ts';
import type { ALDeliveryState } from '../../../packages/shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALStorageEvent } from '../../../packages/shared/alm/storage/al-storage-event.ts';
import type { PlatformBuild } from '../../../packages/shared/api/api-config.ts';

/** A reload signal as the page heard it, with the page's clock. */
export type RehearsalSignal = RallarPageReloadSignal & Readonly<{ atEpochMs: number; }>;

/** A `storage` diagnostics event as the page heard it, with the page's clock. */
export type RehearsalStorageEvent = ALStorageEvent & Readonly<{ atEpochMs: number; }>;

/** What one rehearsal page records (`readRehearsalPageLog`). */
export interface RehearsalLog {
    readonly pageBuild: PlatformBuild | null;
    /** The session the page's facade holds now, which another tab's login on the same origin can replace. */
    readonly sessionId: string | null;
    readonly signals: readonly RehearsalSignal[];
    readonly storage: readonly RehearsalStorageEvent[];
    readonly stale: RallarPageReloadSignal | null;
    /** Promise rejections no page code handled, first line each. */
    readonly unhandledRejections: readonly string[];
    readonly socket: Readonly<{ isOpen: boolean; reconnectAttempts: number; }>;
}

/**
 * A send the delivery handle settled, one the call itself refused, or none because the page no longer holds the
 * rehearsal's probe: it navigated or reloaded since the probe was installed.
 */
export type RehearsalSend =
    | Readonly<{
        kind: 'settled';
        state: ALDeliveryState;
        admittedDurable: boolean;
        failure: ALDeliveryFailure | null;
        elapsedMs: number;
    }>
    | Readonly<{ kind: 'refused-at-call'; errorName: string; message: string; elapsedMs: number; }>
    | Readonly<{ kind: 'probe-gone'; }>;

export const REHEARSAL_VARIANTS: readonly RehearsalVariant[] = ['other-login', 'same-login'];

/**
 * `other-login`: the new tab logs in as another user on the same origin. `same-login`: the new tab connects on the
 * session the origin already stores, the old tab's own.
 */
export type RehearsalVariant = 'other-login' | 'same-login';

export interface RehearsalTabStep {
    readonly browser: string;
    readonly variant: RehearsalVariant;
    readonly send: RehearsalSend;
    /** Null when the page no longer holds the rehearsal's probe, as after a navigation or a reload. */
    readonly log: RehearsalLog | null;
}

export interface RehearsalOldTabEnd extends RehearsalTabStep {
    /** Page loads of the old tab after the deploy started: a reload is one; a same-document navigation is none. */
    readonly loadsAfterDeploy: number;
}

export interface AlmUpgradeRehearsalRecord {
    /** The browsers the run opened tabs in; each step holds one tab per browser and variant. */
    readonly browsers: readonly string[];
    readonly previous: PlatformBuild;
    readonly next: PlatformBuild;
    readonly previousSchemaId: string;
    readonly nextSchemaId: string;
    readonly previousServerBuild: PlatformBuild | null;
    readonly newServerBuild: PlatformBuild | null;
    readonly deploy: Readonly<{ stopStartedAtMs: number; newBuildServingAtMs: number; downMs: number; }>;
    readonly beforeDeploy: readonly RehearsalTabStep[];
    readonly afterDeploy: readonly RehearsalTabStep[];
    readonly newTabs: readonly RehearsalTabStep[];
    readonly oldTabsAfterReclaim: readonly RehearsalOldTabEnd[];
}

export interface RehearsalCheck {
    readonly id: string;
    /** What the check holds the record to: a statement of the upgrade rule or #1070, or that the record is complete. */
    readonly statement: string;
    readonly passed: boolean;
    /** One line per tab that failed it. */
    readonly failures: readonly string[];
}

/** Holds a rehearsal record to `docs/rallar-alm-upgrade-rule.md` and #1070, after checking it is complete. */
export function computeAlmUpgradeRehearsalChecks(record: AlmUpgradeRehearsalRecord): readonly RehearsalCheck[] {
    return [
        toTabsPresentCheck(record),
        toBuildsStatedCheck(record),
        toOpenTabToldToReloadCheck(record),
        toOldTabSendsAcrossDeployCheck(record),
        toNewTabReclaimsCheck(record),
        toOldTabSupersededCheck(record),
        toSameSessionTabReplacedCheck(record),
        toNoTabReloadedByItselfCheck(record)
    ];
}

function toTabsPresentCheck(record: AlmUpgradeRehearsalRecord): RehearsalCheck {
    return toCheck('tabs-present', 'Each step holds exactly one tab per browser the run names and per variant.', [
        ...(record.browsers.length === 0 ? ['no browsers'] : []),
        ...toMissingTabs('beforeDeploy', record.browsers, record.beforeDeploy),
        ...toMissingTabs('afterDeploy', record.browsers, record.afterDeploy),
        ...toMissingTabs('newTabs', record.browsers, record.newTabs),
        ...toMissingTabs('oldTabsAfterReclaim', record.browsers, record.oldTabsAfterReclaim)
    ]);
}

function toBuildsStatedCheck(record: AlmUpgradeRehearsalRecord): RehearsalCheck {
    return toCheck('builds-stated', 'The API and each page state the build they were started or built from.', [
        ...(isSameBuild(record.previousServerBuild, record.previous) ? [] : ['previous API']),
        ...(isSameBuild(record.newServerBuild, record.next) ? [] : ['new API']),
        ...toFailingTabs(record.beforeDeploy, (log) => isSameBuild(log.pageBuild, record.previous)),
        ...toFailingTabs(record.newTabs, (log) => isSameBuild(log.pageBuild, record.next))
    ]);
}

function toOpenTabToldToReloadCheck(record: AlmUpgradeRehearsalRecord): RehearsalCheck {
    return toCheck(
        'open-tab-told-to-reload',
        'An open tab of the previous build signals server-build-newer, naming both builds, once.',
        toFailingTabs(record.oldTabsAfterReclaim, (log) => {
            const signals = log.signals.filter((signal) => signal.reason === 'server-build-newer');
            const [signal] = signals;
            return signals.length === 1 && signal?.reason === 'server-build-newer' &&
                isSameBuild(signal.pageBuild, record.previous) && isSameBuild(signal.serverBuild, record.next);
        })
    );
}

function toOldTabSendsAcrossDeployCheck(record: AlmUpgradeRehearsalRecord): RehearsalCheck {
    return toCheck(
        'old-tab-sends-across-deploy',
        'Messaging keeps running while the page is out of date: a durable send is acknowledged.',
        toFailingTabs(record.afterDeploy, (_log, send) => isAcknowledgedDurable(send))
    );
}

function toNewTabReclaimsCheck(record: AlmUpgradeRehearsalRecord): RehearsalCheck {
    return toCheck(
        'new-tab-reclaims',
        'A new tab\'s first open empties the previous build\'s database, states the schema it found, and sends.',
        toFailingTabs(
            record.newTabs,
            (log, send) =>
                isAcknowledgedDurable(send) &&
                log.storage.some((entry) =>
                    entry.kind === 'reset' && entry.event.reason === 'schema-mismatch' &&
                    entry.event.foundSchemaId === record.previousSchemaId
                )
        )
    );
}

function toOldTabSupersededCheck(record: AlmUpgradeRehearsalRecord): RehearsalCheck {
    return toCheck(
        'old-tab-superseded',
        'The old tab\'s next durable send fails storage-unavailable, superseded, and it signals storage-reclaimed.',
        toFailingTabs(
            record.oldTabsAfterReclaim.filter((tab) => tab.variant === 'other-login'),
            (log, send) =>
                send.kind === 'settled' && send.state === 'failed' &&
                send.failure?.kind === 'storage-unavailable' && send.failure.cause === 'superseded' &&
                log.storage.some((entry) =>
                    entry.kind === 'health' && entry.status === 'failing' &&
                    entry.lastFailure?.cause === 'superseded'
                ) &&
                log.signals.filter((signal) => signal.reason === 'storage-reclaimed').length === 1
        )
    );
}

function toSameSessionTabReplacedCheck(record: AlmUpgradeRehearsalRecord): RehearsalCheck {
    return toCheck(
        'same-session-tab-replaced',
        'The tab that connects last replaces the other tab of its session, which then refuses a send (#1070).',
        toFailingTabs(
            record.oldTabsAfterReclaim.filter((tab) => tab.variant === 'same-login'),
            (_log, send) => send.kind === 'refused-at-call' && send.message === RALLAR_NOT_CONNECTED_MESSAGE
        )
    );
}

function toNoTabReloadedByItselfCheck(record: AlmUpgradeRehearsalRecord): RehearsalCheck {
    return toCheck(
        'no-tab-reloaded-by-itself',
        'The platform signals and never reloads a page itself; the rehearsal page does not reload on it.',
        toFailingTabs(
            record.oldTabsAfterReclaim,
            (_log, send, tab) => send.kind !== 'probe-gone' && tab.loadsAfterDeploy === 0
        )
    );
}

function toCheck(id: string, statement: string, failures: readonly string[]): RehearsalCheck {
    return { id, statement, passed: failures.length === 0, failures };
}

/** A tab whose page lost the probe fails every check that reads its log. */
function toFailingTabs<Tab extends RehearsalTabStep>(
    tabs: readonly Tab[],
    holds: (log: RehearsalLog, send: RehearsalSend, tab: Tab) => boolean
): string[] {
    return tabs.filter((tab) => tab.log === null || !holds(tab.log, tab.send, tab))
        .map((tab) => `${tab.browser} ${tab.variant}`);
}

function toMissingTabs(step: string, browsers: readonly string[], tabs: readonly RehearsalTabStep[]): string[] {
    const expected = browsers.flatMap((browser) => REHEARSAL_VARIANTS.map((variant) => `${browser} ${variant}`));
    const found = tabs.map((tab) => `${tab.browser} ${tab.variant}`);
    return [...new Set([...expected, ...found])]
        .filter((key) => !expected.includes(key) || found.filter((entry) => entry === key).length !== 1)
        .map((key) => `${step} ${key}`);
}

function isAcknowledgedDurable(send: RehearsalSend): boolean {
    return send.kind === 'settled' && send.state === 'acknowledged' && send.admittedDurable === true;
}

function isSameBuild(found: PlatformBuild | null, expected: PlatformBuild): boolean {
    return found?.id === expected.id && found.committedAtEpochMs === expected.committedAtEpochMs;
}
