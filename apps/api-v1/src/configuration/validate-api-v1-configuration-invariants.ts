import {
    BUN_MAX_IDLE_TIMEOUT_SECONDS,
    computeHttpIdleTimeoutSeconds
} from '@shared-server/http/compute-http-idle-timeout-seconds.ts';
import {
    STATE_EVENT_RETENTION_MARGIN_MS,
    type StateEventRetention
} from '@shared-server/rallar-system/state-events/retention/state-event-retention.ts';
import { validateEffectiveGroupTopologyConfigRules } from '@shared-server/rallar-system/topology/config/group-topology-config.ts';
import { validateWebSocketHost } from '@shared/websocket/validate-web-socket-host.ts';

import type {
    ApiV1AppInboxConfiguration,
    ApiV1AuthenticationConfiguration,
    ApiV1BlackBoxConfiguration,
    ApiV1ConfigurationProfile,
    ApiV1DatabaseConfiguration,
    ApiV1GroupConfiguration,
    ApiV1HttpConfiguration,
    ApiV1IceConfiguration,
    ApiV1MatchmakingConfiguration,
    ApiV1PublicApiConfiguration,
    ApiV1StateApiConfiguration,
    ApiV1TopologyConfiguration
} from './api-v1-configuration.ts';
import { computeApiShutdownGraceMs } from './compute-api-shutdown-grace-ms.ts';
import { collectEventMatchHostingIssues } from './decode-api-v1-matchmaking.ts';

export interface ApiV1ConfigurationInvariantCollector {
    isValid(...paths: readonly string[]): boolean;
    invariant(path: string, code: string, message: string): void;
}

export interface ValidateApiV1ConfigurationInvariantsInput {
    readonly profileName: ApiV1ConfigurationProfile['name'];
    readonly productionHardening: boolean;
    readonly http: ApiV1HttpConfiguration;
    readonly publicApi: ApiV1PublicApiConfiguration;
    readonly database: ApiV1DatabaseConfiguration;
    readonly authentication: ApiV1AuthenticationConfiguration;
    /** The identities the repository carries a login for, also while the profile accepts none of those logins. */
    readonly bundledClientIds: readonly string[];
    readonly stateApi: ApiV1StateApiConfiguration;
    readonly matchmaking: ApiV1MatchmakingConfiguration;
    readonly group: ApiV1GroupConfiguration;
    readonly topology: ApiV1TopologyConfiguration;
    readonly appInbox: ApiV1AppInboxConfiguration;
    readonly stateEventRetention: StateEventRetention.Limits;
    readonly ice: ApiV1IceConfiguration;
    readonly blackBox: ApiV1BlackBoxConfiguration;
}

export function validateApiV1ConfigurationInvariants(
    collector: ApiV1ConfigurationInvariantCollector,
    configuration: ValidateApiV1ConfigurationInvariantsInput
): void {
    validateTopologyPlanningInvariants(collector, configuration.topology);
    validateTopologyDeliveryInvariants(collector, configuration.topology);
    const completionWait = configuration.appInbox.completionWait;
    if (
        collector.isValid(
            'appInbox.completionWait.retryIntervalMs',
            'appInbox.completionWait.maxRetryIntervalMs'
        ) && completionWait.retryIntervalMs > completionWait.maxRetryIntervalMs
    ) {
        collector.invariant(
            'appInbox.completionWait.retryIntervalMs',
            'retry-interval-exceeds-maximum',
            'Initial AppInbox retry interval must not exceed the maximum retry interval.'
        );
    }
    validateHttpWaitBoundInvariants(collector, configuration);
    validateStateEventRetentionInvariants(collector, configuration);
    validateDatabaseModeInvariants(collector, configuration);
    validateStateReadAuthorization(collector, configuration);
    collectEventMatchHostingIssues(collector, configuration.group, configuration.matchmaking);
    if (
        collector.isValid('authentication.credentialSecret') &&
        configuration.authentication.credentialSecret.length < 32
    ) {
        collector.invariant(
            'authentication.credentialSecret',
            'auth-secret-strength',
            'Authentication credential secret does not meet the required strength policy.'
        );
    }
    if (configuration.productionHardening) {
        validateProductionHardening(collector, configuration);
    }
    if (configuration.profileName === 'prod') {
        validateConvenientProductionPrivileges(collector, configuration);
    }
}

/** A repeated command whose receipt is still stored needs the event that the receipt names. */
function validateStateEventRetentionInvariants(
    collector: ApiV1ConfigurationInvariantCollector,
    configuration: Pick<ValidateApiV1ConfigurationInvariantsInput, 'appInbox' | 'stateEventRetention'>
): void {
    const minimumMs = configuration.appInbox.finishedRetentionMs + STATE_EVENT_RETENTION_MARGIN_MS;
    for (const field of ['historyMs', 'heartbeatMs'] as const) {
        const path = `stateEventRetention.${field}`;
        if (
            collector.isValid(path, 'appInbox.finishedRetentionMs') &&
            configuration.stateEventRetention[field] < minimumMs
        ) {
            collector.invariant(
                path,
                'retention-too-close-to-receipts',
                'State events must be kept at least a day longer than the finished AppInbox retention.'
            );
        }
    }
}

function validateDatabaseModeInvariants(
    collector: ApiV1ConfigurationInvariantCollector,
    configuration: ValidateApiV1ConfigurationInvariantsInput
): void {
    if (
        configuration.topology.replay.queueWorkers === 'disabled' &&
        configuration.database.mode !== 'postgres'
    ) {
        collector.invariant(
            'topology.replay.queueWorkers',
            'disabled-workers-require-postgres',
            'Disabled API queue workers require PostgreSQL delivery.'
        );
    }
    if (
        configuration.blackBox.pgliteEvidence.mode === 'directory' &&
        configuration.database.mode === 'postgres'
    ) {
        collector.invariant(
            'blackBox.pgliteEvidence.mode',
            'pglite-evidence-requires-pglite',
            'PGlite evidence publication requires a PGlite database mode.'
        );
    }
}

function validateStateReadAuthorization(
    collector: ApiV1ConfigurationInvariantCollector,
    configuration: ValidateApiV1ConfigurationInvariantsInput
): void {
    if (configuration.stateApi.strictReadAuthorization) {
        return;
    }
    if (configuration.productionHardening) {
        collector.invariant(
            'stateApi.strictReadAuthorization',
            'hardening-strict-state-reads',
            'Production hardening requires strict state-read authorization.'
        );
    }
    else if (
        Object.values(configuration.matchmaking.policiesByApplication).some((policy) =>
            policy.opposingPartySizes !== undefined || policy.eventFormats !== undefined
        )
    ) {
        collector.invariant(
            'stateApi.strictReadAuthorization',
            'opposing-parties-require-strict-state-reads',
            'Opposing parties require strict state-read authorization to keep room membership and sides private.'
        );
    }
}

function validateTopologyPlanningInvariants(
    collector: ApiV1ConfigurationInvariantCollector,
    topology: ApiV1TopologyConfiguration
): void {
    const planning = topology.planning;
    const ruleIssues = validateEffectiveGroupTopologyConfigRules({
        topologyKind: planning.topologyKind,
        degreeLimit: planning.degreeLimit,
        treeMinSize: planning.treeMinSize,
        meshMinSize: planning.meshMinSize,
        meshParamK: planning.meshParamK
    });
    for (const { fields, issue } of ruleIssues) {
        if (collector.isValid(...fields.map((field) => `topology.planning.${field}`))) {
            collector.invariant(['topology.planning', ...(issue.path ?? [])].join('.'), issue.code, issue.message);
        }
    }
    const recompute = topology.recompute;
    if (
        collector.isValid(
            'topology.recompute.formationDebounceMs',
            'topology.recompute.formationMaxWaitMs'
        ) && recompute.formationMaxWaitMs < recompute.formationDebounceMs
    ) {
        collector.invariant(
            'topology.recompute.formationMaxWaitMs',
            'replan-maximum-wait-below-debounce',
            'The replan maximum wait must not be shorter than the replan debounce it bounds.'
        );
    }
}

function validateTopologyDeliveryInvariants(
    collector: ApiV1ConfigurationInvariantCollector,
    topology: ApiV1TopologyConfiguration
): void {
    const delivery = topology.delivery;
    if (
        collector.isValid(
            'topology.delivery.heartbeatIntervalMs',
            'topology.delivery.leaseDurationMs'
        ) && delivery.heartbeatIntervalMs >= delivery.leaseDurationMs
    ) {
        collector.invariant(
            'topology.delivery.heartbeatIntervalMs',
            'heartbeat-exceeds-lease',
            'Delivery heartbeat interval must be shorter than the stream lease.'
        );
    }
    if (
        collector.isValid(
            'topology.delivery.pageSize',
            'topology.delivery.maxEntriesPerTurn'
        ) && delivery.pageSize > delivery.maxEntriesPerTurn
    ) {
        collector.invariant(
            'topology.delivery.pageSize',
            'page-exceeds-turn',
            'Delivery page size must not exceed maximum entries per turn.'
        );
    }
}

function validateConvenientProductionPrivileges(
    collector: ApiV1ConfigurationInvariantCollector,
    configuration: ValidateApiV1ConfigurationInvariantsInput
): void {
    const operatorToken = configuration.blackBox.operatorToken;
    if (operatorToken.mode === 'enabled' && operatorToken.allowedClientIds.length === 0) {
        collector.invariant(
            'blackBox.operatorToken.allowedClientIds',
            'production-operator-allowlist-required',
            'Convenient production operator-token issuance requires an explicit client allowlist.'
        );
    }
    const bundledClientIds = new Set(configuration.bundledClientIds);
    if (
        configuration.authentication.adminClientIds.some((clientId) => bundledClientIds.has(clientId))
    ) {
        collector.invariant(
            'authentication.adminClientIds',
            'production-demo-privilege-overlap',
            'Convenient production administrators must not use bundled demo identities.'
        );
    }
    if (
        operatorToken.allowedClientIds.some((clientId) => bundledClientIds.has(clientId))
    ) {
        collector.invariant(
            'blackBox.operatorToken.allowedClientIds',
            'production-demo-privilege-overlap',
            'Convenient production operators must not use bundled demo identities.'
        );
    }
}

function validateProductionHardening(
    collector: ApiV1ConfigurationInvariantCollector,
    configuration: ValidateApiV1ConfigurationInvariantsInput
): void {
    validateTransportHardening(collector, configuration);
    validateAuthenticationHardening(collector, configuration);
    validateOperationalHardening(collector, configuration);
}

function validateTransportHardening(
    collector: ApiV1ConfigurationInvariantCollector,
    configuration: ValidateApiV1ConfigurationInvariantsInput
): void {
    if (configuration.database.mode !== 'postgres') {
        collector.invariant(
            'database.mode',
            'hardening-postgres',
            'Production hardening requires PostgreSQL.'
        );
    }
    if (configuration.database.pubSub !== 'postgres') {
        collector.invariant(
            'database.pubSub',
            'hardening-postgres-pub-sub',
            'Production hardening requires PostgreSQL pub/sub.'
        );
    }
    if (!hasExactProtocol(configuration.publicApi.apiBaseUrl, 'https:')) {
        collector.invariant(
            'publicApi.apiBaseUrl',
            'hardening-https-api',
            'Production hardening requires an HTTPS API base URL.'
        );
    }
    if (!hasExactProtocol(configuration.publicApi.wsBaseUrl, 'wss:')) {
        collector.invariant(
            'publicApi.wsBaseUrl',
            'hardening-wss-api',
            'Production hardening requires a WSS base URL.'
        );
    }
    if (collector.isValid('publicApi.apiBaseUrl', 'publicApi.wsBaseUrl')) {
        const hostMismatch = validateWebSocketHost(
            new URL(configuration.publicApi.apiBaseUrl),
            new URL(configuration.publicApi.wsBaseUrl)
        );
        if (hostMismatch !== null) {
            collector.invariant('publicApi.wsBaseUrl', 'websocket-host-mismatch', hostMismatch);
        }
    }
    if (
        configuration.http.corsOrigins.length === 0 ||
        configuration.http.corsOrigins.some((origin) => !hasExactProtocol(origin, 'https:'))
    ) {
        collector.invariant(
            'http.corsOrigins',
            'hardening-https-origins',
            'Production hardening requires one or more exact HTTPS origins.'
        );
    }
}

function validateAuthenticationHardening(
    collector: ApiV1ConfigurationInvariantCollector,
    configuration: ValidateApiV1ConfigurationInvariantsInput
): void {
    if (configuration.authentication.registrationMode !== 'admin') {
        collector.invariant(
            'authentication.registrationMode',
            'hardening-admin-registration',
            'Production hardening requires admin-only registration.'
        );
    }
    if (configuration.authentication.staticClientsMode !== 'disabled') {
        collector.invariant(
            'authentication.staticClientsMode',
            'hardening-static-clients-disabled',
            'Production hardening requires disabled static clients.'
        );
    }
    if (
        configuration.authentication.adminClientIds.length === 0 ||
        configuration.authentication.adminClientIds.some((clientId) => clientId.toLowerCase() === 'admin')
    ) {
        collector.invariant(
            'authentication.adminClientIds',
            'hardening-non-demo-admins',
            'Production hardening requires at least one non-demo administrator identity.'
        );
    }
}

function validateOperationalHardening(
    collector: ApiV1ConfigurationInvariantCollector,
    configuration: ValidateApiV1ConfigurationInvariantsInput
): void {
    if (configuration.ice.mode !== 'metered') {
        collector.invariant(
            'ice.mode',
            'hardening-metered-ice',
            'Production hardening requires Metered ICE.'
        );
    }
    if (
        configuration.blackBox.operatorToken.mode !== 'enabled' ||
        configuration.blackBox.operatorToken.allowedClientIds.length === 0
    ) {
        collector.invariant(
            'blackBox.operatorToken',
            'hardening-operator-token',
            'Production hardening requires an explicit operator-token issuer.'
        );
    }
}

function hasExactProtocol(value: string, protocol: 'https:' | 'wss:'): boolean {
    try {
        return new URL(value).protocol === protocol;
    }
    catch {
        return false;
    }
}

/** A mutation request may wait its full completion wait: the idle bound and the shutdown drain must both outlast it. */
function validateHttpWaitBoundInvariants(
    collector: ApiV1ConfigurationInvariantCollector,
    configuration: Pick<ValidateApiV1ConfigurationInvariantsInput, 'http' | 'appInbox'>
): void {
    if (!collector.isValid('appInbox.completionWait.maxElapsedMs')) {
        return;
    }
    const idleTimeoutSeconds = computeHttpIdleTimeoutSeconds(configuration.appInbox.completionWait.maxElapsedMs);
    if (idleTimeoutSeconds > BUN_MAX_IDLE_TIMEOUT_SECONDS) {
        collector.invariant(
            'appInbox.completionWait.maxElapsedMs',
            'completion-wait-exceeds-http-idle-bound',
            `AppInbox completion wait must leave the HTTP idle bound within ${BUN_MAX_IDLE_TIMEOUT_SECONDS} seconds.`
        );
    }
    if (
        collector.isValid('http.shutdownDeadlineMs') &&
        computeApiShutdownGraceMs(configuration.http) < idleTimeoutSeconds * 1000
    ) {
        collector.invariant(
            'http.shutdownDeadlineMs',
            'shutdown-deadline-cuts-completion-wait',
            `The shutdown deadline must leave a drain of at least the ${idleTimeoutSeconds} s HTTP idle bound.`
        );
    }
}
