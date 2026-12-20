/** A build as the API and a page state it: the commit id and its commit time. */
export interface RehearsalBuildIdentity {
    readonly id: string;
    readonly committedAtEpochMs: number;
}

/** What one rehearsal page records (`readRehearsalPageLog`); entries stay untyped JSON as the page wrote them. */
export interface RehearsalLog {
    readonly pageBuild: RehearsalBuildIdentity | null;
    /** The session the page's facade holds now, which another tab's login on the same origin can replace. */
    readonly sessionId: string | null;
    readonly signals: readonly unknown[];
    readonly storage: readonly unknown[];
    readonly stale: unknown;
    /** Promise rejections no page code handled, first line each. */
    readonly unhandledRejections: readonly string[];
    readonly socket: Readonly<{ isOpen: boolean; reconnectAttempts: number; }>;
}

export interface RehearsalSend {
    readonly kind: 'settled' | 'refused-at-call';
    readonly state?: string;
    readonly admittedDurable?: boolean;
    readonly failure?: unknown;
    readonly elapsedMs: number;
    readonly message?: string;
}

/**
 * `other-login`: the new tab logs in as another user on the same origin. `same-login`: the new tab connects on the
 * session the origin already stores, the old tab's own.
 */
export type RehearsalVariant = 'other-login' | 'same-login';

export interface RehearsalTabStep {
    readonly browser: string;
    readonly variant: RehearsalVariant;
    readonly send: RehearsalSend;
    readonly log: RehearsalLog;
}

export interface RehearsalOldTabEnd extends RehearsalTabStep {
    /** Main-frame navigations of the old tab after the deploy started; a reload counts as one. */
    readonly navigationsAfterDeploy: number;
}

export interface AlmUpgradeRehearsalRecord {
    readonly previous: RehearsalBuildIdentity;
    readonly next: RehearsalBuildIdentity;
    readonly previousSchemaId: string;
    readonly nextSchemaId: string;
    readonly previousServerBuild: RehearsalBuildIdentity | null;
    readonly newServerBuild: RehearsalBuildIdentity | null;
    readonly deploy: Readonly<{ stopStartedAtMs: number; newBuildServingAtMs: number; downMs: number; }>;
    readonly beforeDeploy: readonly RehearsalTabStep[];
    readonly afterDeploy: readonly RehearsalTabStep[];
    readonly newTabs: readonly RehearsalTabStep[];
    readonly oldTabsAfterReclaim: readonly RehearsalOldTabEnd[];
}

export interface RehearsalCheck {
    readonly id: string;
    /** The upgrade rule's statement the check holds the record to. */
    readonly statement: string;
    readonly passed: boolean;
    /** One line per tab that failed it. */
    readonly failures: readonly string[];
}

/** Holds a rehearsal record to what `docs/rallar-alm-upgrade-rule.md` states; computes, decides nothing else. */
export function computeAlmUpgradeRehearsalChecks(record: AlmUpgradeRehearsalRecord): readonly RehearsalCheck[] {
    return [
        toCheck('builds-stated', 'The API and each page state the build they were started or built from.', [
            ...(isSameBuild(record.previousServerBuild, record.previous) ? [] : ['previous API']),
            ...(isSameBuild(record.newServerBuild, record.next) ? [] : ['new API']),
            ...findTabs(record.beforeDeploy, (tab) => isSameBuild(tab.log.pageBuild, record.previous)),
            ...findTabs(record.newTabs, (tab) => isSameBuild(tab.log.pageBuild, record.next))
        ]),
        toCheck(
            'open-tab-told-to-reload',
            'An open tab of the previous build signals server-build-newer, naming both builds, once.',
            findTabs(record.afterDeploy, (tab) => {
                const signals = tab.log.signals.filter((signal) =>
                    readField(signal, 'reason') === 'server-build-newer'
                );
                return signals.length === 1 && isSameBuild(readField(signals[0], 'pageBuild'), record.previous) &&
                    isSameBuild(readField(signals[0], 'serverBuild'), record.next);
            })
        ),
        toCheck(
            'old-tab-sends-across-deploy',
            'Messaging keeps running while the page is out of date: a durable send is acknowledged.',
            findTabs(record.afterDeploy, (tab) => isAcknowledgedDurable(tab.send))
        ),
        toCheck(
            'new-tab-reclaims',
            'A new tab\'s first open empties the previous build\'s database, states the schema it found, and sends.',
            findTabs(
                record.newTabs,
                (tab) =>
                    isAcknowledgedDurable(tab.send) &&
                    tab.log.storage.some((entry) =>
                        readField(entry, 'kind') === 'reset' &&
                        readField(readField(entry, 'event'), 'reason') === 'schema-mismatch' &&
                        readField(readField(entry, 'event'), 'foundSchemaId') === record.previousSchemaId
                    )
            )
        ),
        toCheck(
            'old-tab-superseded',
            'The old tab\'s next durable send fails storage-unavailable, superseded, and it signals storage-reclaimed.',
            findTabs(
                record.oldTabsAfterReclaim.filter((tab) => tab.variant === 'other-login'),
                (tab) =>
                    tab.send.kind === 'settled' && tab.send.state === 'failed' &&
                    readField(tab.send.failure, 'kind') === 'storage-unavailable' &&
                    readField(tab.send.failure, 'cause') === 'superseded' &&
                    tab.log.storage.some((entry) =>
                        readField(entry, 'kind') === 'health' && readField(entry, 'status') === 'failing' &&
                        readField(readField(entry, 'lastFailure'), 'cause') === 'superseded'
                    ) &&
                    tab.log.signals.filter((signal) => readField(signal, 'reason') === 'storage-reclaimed').length === 1
            )
        ),
        toCheck(
            'same-session-tab-replaced',
            'The tab that connects last replaces the other tab of its session, which then refuses a send (#1070).',
            findTabs(
                record.oldTabsAfterReclaim.filter((tab) => tab.variant === 'same-login'),
                (tab) => tab.send.kind === 'refused-at-call' && (tab.send.message ?? '').includes('not connected')
            )
        ),
        toCheck(
            'no-tab-reloaded-by-itself',
            'The platform signals and never reloads a page itself; the rehearsal page does not reload on it.',
            findTabs(record.oldTabsAfterReclaim, (tab) => tab.navigationsAfterDeploy === 0)
        )
    ];
}

function toCheck(id: string, statement: string, failures: readonly string[]): RehearsalCheck {
    return { id, statement, passed: failures.length === 0, failures };
}

function findTabs<Tab extends RehearsalTabStep>(tabs: readonly Tab[], holds: (tab: Tab) => boolean): string[] {
    return tabs.filter((tab) => !holds(tab)).map((tab) => `${tab.browser} ${tab.variant}`);
}

function isAcknowledgedDurable(send: RehearsalSend): boolean {
    return send.kind === 'settled' && send.state === 'acknowledged' && send.admittedDurable === true;
}

function isSameBuild(found: unknown, expected: RehearsalBuildIdentity): boolean {
    return readField(found, 'id') === expected.id &&
        readField(found, 'committedAtEpochMs') === expected.committedAtEpochMs;
}

function readField(value: unknown, name: string): unknown {
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[name] : undefined;
}
