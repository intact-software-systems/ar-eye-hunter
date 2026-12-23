import {
    ADMIN_PRUNE_APP_OUTBOX_TOPIC,
    decodeAdminPruneOutboxMessage,
    type AdminPrunePageWork
} from '@shared-server/rallar-system/admin-operations/prune/admin-prune-page-codec.ts';
import {
    type ApiV1StateWriteEvidence,
    type ApiV1StateWriteEvidenceSpec,
    type InboxRow,
    type OutboxRow,
    type OverdueRecoveryEvidence,
    type ParsedInboxRow
} from './api-v1-state-write-evidence-contracts.ts';
import {
    collectEvidenceNamedStrings,
    parseEvidenceJson
} from './api-v1-state-write-json-evidence.ts';
import type { PersistedCommandEvidence } from './api-v1-state-write-receipt-evidence.ts';
import { validatePersistedAppInboxResult } from './api-v1-state-write-result-evidence.ts';
import { matchesRoomAccessEffect, type RoomAccessEvidenceIdentity } from './room-access-effect-evidence.ts';
import { toAdminPrunePageEvidence } from './to-admin-prune-page-evidence.ts';
import { toStateWriteEvidenceInstant } from './to-state-write-evidence-instant.ts';

export interface ApiV1StateWriteEvidenceDerivationInput {
    readonly spec: ApiV1StateWriteEvidenceSpec;
    readonly rawRows: readonly InboxRow[];
    readonly rawOutboxRows?: readonly OutboxRow[];
    readonly intermediateMutationIntents?: readonly Record<string, unknown>[];
    readonly overdueRecoveryFixture?: OverdueRecoveryEvidence;
    readonly commandEvidence?: readonly PersistedCommandEvidence[];
}

interface EvidenceMessageIdentity {
    readonly msgId: string | undefined;
    readonly typeId: string | undefined;
}

interface CanonicalOutboxEffect {
    readonly commandId: string;
    readonly effectKind: string;
    readonly outboxId: string;
    readonly adminPrunePage?: AdminPrunePageWork;
}

interface LinkedOutboxEvidence {
    readonly resourceId: string;
    readonly outboxId: string;
    readonly topicId: string;
    readonly typeId: string;
    readonly status: string;
    readonly commandId: string;
    readonly appInboxResourceId: string;
    readonly appInboxTopicId: string;
    readonly appInboxContextId: string;
    readonly effectKind: string;
    readonly adminPrunePageCategory?: string;
    readonly adminPrunePageMatchesCommand?: boolean;
    readonly stage: 'direct' | 'downstream';
}

interface DerivedEvidenceResultInput {
    readonly spec: ApiV1StateWriteEvidenceSpec;
    readonly selectedTypes: ReadonlySet<string>;
    readonly selectedPrefixes: readonly string[];
    readonly appInbox: readonly ParsedInboxRow[];
    readonly statusResultFailures: number;
    readonly resourceOutbox: readonly LinkedOutboxEvidence[];
    readonly downstreamOutbox: readonly LinkedOutboxEvidence[];
    readonly effectFailures: readonly ParsedInboxRow[];
    readonly intermediateMutationIntents: readonly Record<string, unknown>[];
    readonly overdueRecoveryFixture?: OverdueRecoveryEvidence;
}

interface FinalEffectFailureInput {
    readonly spec: ApiV1StateWriteEvidenceSpec;
    readonly appInbox: readonly ParsedInboxRow[];
    readonly resourceOutbox: readonly LinkedOutboxEvidence[];
    readonly commandEvidence: readonly PersistedCommandEvidence[];
}

interface SelectAppInboxEvidenceInput {
    readonly rawRows: readonly InboxRow[];
    readonly commandEvidence: readonly PersistedCommandEvidence[];
    readonly selectedTypes: ReadonlySet<string>;
    readonly selectedPrefixes: readonly string[];
}

export function parseApiV1StateWriteEvidenceRow(
    row: InboxRow,
    commandEvidence?: PersistedCommandEvidence
): ParsedInboxRow {
    const envelope = parseEvidenceJson(row.ri_resource);
    const commandType = commandEvidence?.commandType ??
        toEvidenceMessageIdentity(envelope).typeId ?? 'UNKNOWN';
    const commandIds = new Set(commandEvidence?.commandIds ?? []);
    if (!commandEvidence) {
        collectEvidenceNamedStrings(
            envelope,
            new Set(['commandId', 'deliveryId', 'jobId', 'requestId', 'updateId']),
            commandIds
        );
    }
    const resultEvidence = validatePersistedAppInboxResult({
        commandType,
        commandIds: [...commandIds],
        resultStatus: row.result_status ?? 'MISSING',
        resultResource: row.result_resource,
        authoritativeReceipt: commandEvidence?.receipt,
        commandScope: commandEvidence?.commandScope,
        adminPruneCommand: commandEvidence?.adminPruneCommand,
        requireAuthoritativeReceipt: commandEvidence !== undefined
    });
    const iso = (value: Date | string | null): string | null =>
        value ? toStateWriteEvidenceInstant(value).toString() : null;
    return {
        rowId: Number(row.ri_row_id),
        resourceId: row.ri_resource_id,
        topicId: row.ri_topic_id,
        contextId: row.fk_ext_bank_id,
        commandType,
        commandIds: [...commandIds].sort(),
        status: row.ri_status,
        resultStatus: row.result_status ?? 'MISSING',
        attempts: Number(row.ri_attempts),
        startAt: iso(row.start_ts),
        endAt: iso(row.end_ts),
        nextAt: iso(row.next_ts),
        outboxIds: [...(resultEvidence.receipt?.outboxIds ?? [])].sort(),
        durableResult: resultEvidence.result,
        durableResultValid: resultEvidence.valid &&
            (commandEvidence?.valid ?? true),
        ...((commandEvidence?.failure ?? resultEvidence.failure)
            ? {
                durableResultFailure: commandEvidence?.failure ??
                    resultEvidence.failure
            }
            : {}),
        ...(resultEvidence.receipt ? { receipt: resultEvidence.receipt } : {})
    };
}

export function deriveApiV1StateWriteEvidence({
    spec,
    rawRows,
    rawOutboxRows = [],
    intermediateMutationIntents = [],
    overdueRecoveryFixture,
    commandEvidence = []
}: ApiV1StateWriteEvidenceDerivationInput): ApiV1StateWriteEvidence {
    const selectedTypes = new Set(spec.commandTypes ?? []);
    const selectedPrefixes = spec.commandIdPrefixes ?? [];
    const appInbox = selectAppInboxEvidence({
        rawRows,
        commandEvidence,
        selectedTypes,
        selectedPrefixes
    });
    const statusResultFailures = appInbox.filter(
        (row) =>
            (row.status === 'COMPLETED' && row.resultStatus !== 'COMPLETED') ||
            (row.status === 'FAILED' && row.resultStatus !== 'FAILED') ||
            !['COMPLETED', 'FAILED'].includes(row.status) ||
            !row.durableResultValid
    ).length;
    const linkedOutbox = linkOutboxEvidence(
        appInbox,
        rawOutboxRows,
        commandEvidence
    );
    const resourceOutbox = linkedOutbox.filter((effect) => effect.stage === 'direct');
    const downstreamOutbox = linkedOutbox.filter((effect) => effect.stage === 'downstream');
    const effectFailures = findFinalEffectFailures({
        spec,
        appInbox,
        resourceOutbox,
        commandEvidence
    });
    const adminPruneEvidence = appInbox
        .flatMap((row) => findPersistedCommandEvidence(commandEvidence, row) ?? [])
        .filter((evidence) => evidence.adminPruneCommand !== undefined);
    return {
        ...createDerivedEvidenceResult({
            spec,
            selectedTypes,
            selectedPrefixes,
            appInbox,
            statusResultFailures,
            resourceOutbox,
            downstreamOutbox,
            effectFailures,
            intermediateMutationIntents,
            overdueRecoveryFixture
        }),
        ...(adminPruneEvidence.length === 0 ? {} : toAdminPrunePageEvidence({
            commandEvidence: adminPruneEvidence,
            effects: resourceOutbox
        }))
    };
}

function toEvidenceMessageIdentity(
    envelope: unknown
): EvidenceMessageIdentity {
    const id = envelope !== null && typeof envelope === 'object' && 'id' in envelope
        ? envelope.id
        : undefined;
    const payload = envelope !== null && typeof envelope === 'object' && 'payload' in envelope
        ? envelope.payload
        : undefined;
    return {
        msgId: id !== null && typeof id === 'object' && 'msgId' in id &&
                typeof id.msgId === 'string'
            ? id.msgId
            : undefined,
        typeId: payload !== null && typeof payload === 'object' &&
                'typeId' in payload && typeof payload.typeId === 'string'
            ? payload.typeId
            : undefined
    };
}

function canonicalEffect(row: OutboxRow): CanonicalOutboxEffect | undefined {
    const envelope = toEvidenceMessageIdentity(
        parseEvidenceJson(row.ri_resource)
    );
    const msgId = envelope.msgId;
    if (typeof msgId !== 'string') {
        return undefined;
    }
    for (
        const marker of [
            ':rtc-topology-recompute:',
            ':group-presence-summary:',
            ':principal-state:'
        ]
    ) {
        const index = msgId.indexOf(marker);
        if (index > 0) {
            return {
                commandId: msgId.slice(0, index),
                effectKind: effectKind(row),
                outboxId: msgId
            };
        }
    }
    const crdt = /^crdt:(.+):(reply|fanout)$/.exec(msgId);
    if (
        row.ri_type_id === 'WS_OUTBOX' &&
        crdt &&
        ((crdt[2] === 'reply' &&
            envelope.typeId === 'rallar.crdt.append-response.v1') ||
            (crdt[2] === 'fanout' && envelope.typeId === 'rallar.crdt.update.v1'))
    ) {
        return {
            commandId: crdt[1],
            effectKind: crdt[2] === 'reply'
                ? 'crdt-append-reply'
                : 'crdt-update-fanout',
            outboxId: msgId
        };
    }
    return toAdminPruneEffect(row);
}

function isCoMemberViewRow(row: OutboxRow): boolean {
    return row.ri_type_id === 'WS_OUTBOX' && row.ri_topic_id === 'client-state.co-member-view';
}

/** A co-member view's message id is a digest that names no command; only its command's receipt lists the row. */
function toCoMemberViewEffect(row: OutboxRow, commandId: string | undefined): CanonicalOutboxEffect | undefined {
    const msgId = toEvidenceMessageIdentity(parseEvidenceJson(row.ri_resource)).msgId;
    return commandId === undefined || msgId === undefined
        ? undefined
        : { commandId, effectKind: 'principal-state:co-member-view', outboxId: msgId };
}

function toAdminPruneEffect(
    row: OutboxRow
): CanonicalOutboxEffect | undefined {
    if (
        row.ri_type_id === 'APP_OUTBOX' &&
        row.ri_topic_id === ADMIN_PRUNE_APP_OUTBOX_TOPIC
    ) {
        try {
            const { work } = decodeAdminPruneOutboxMessage({
                key: {
                    resourceId: row.ri_resource_id,
                    topicId: row.ri_topic_id,
                    contextId: row.fk_ext_bank_id
                },
                resource: row.ri_resource,
                typeId: row.ri_type_id
            });
            return {
                commandId: work.jobId,
                effectKind: 'admin-prune-page',
                outboxId: row.ri_resource_id,
                adminPrunePage: work
            };
        }
        catch {
            return undefined;
        }
    }
    return undefined;
}

function effectKind(row: OutboxRow): string {
    if (row.ri_topic_id === 'app-outbox.group-presence-summary') {
        return 'group-presence-summary';
    }
    if (row.ri_topic_id === 'app-outbox.rtc-topology') {
        return 'rtc-topology-recompute';
    }
    if (row.ri_type_id === 'WS_OUTBOX' && row.ri_topic_id === 'client-state.snapshot') {
        return 'principal-state:snapshot';
    }
    if (row.ri_type_id === 'WS_OUTBOX' && row.ri_topic_id === 'client-state.event') {
        return 'principal-state:event';
    }
    return `${row.ri_type_id}:${row.ri_topic_id}`;
}

function sameMultiset(left: readonly string[], right: readonly string[]): boolean {
    return JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
}

function findFinalEffectFailures({
    spec,
    appInbox,
    resourceOutbox,
    commandEvidence
}: FinalEffectFailureInput): readonly ParsedInboxRow[] {
    return appInbox.filter((row) => {
        const expected = spec.expectedEffectsByCommandType?.[row.commandType];
        if (!expected || row.status !== 'COMPLETED') {
            return false;
        }
        const effects = resourceOutbox.filter((effect) =>
            effect.appInboxResourceId === row.resourceId &&
            effect.appInboxTopicId === row.topicId &&
            effect.appInboxContextId === row.contextId
        );
        const actual = effects.map((effect) => effect.effectKind);
        const receiptIds = row.receipt?.outboxIds;
        const adminPruneCommand = findPersistedCommandEvidence(commandEvidence, row)
            ?.adminPruneCommand;
        const adminPageCategories = effects.flatMap((effect) =>
            effect.adminPrunePageCategory === undefined
                ? []
                : [effect.adminPrunePageCategory]
        );
        const adminPageFailure = row.commandType === 'ADMIN_PRUNE_EXPIRED' &&
            (
                adminPruneCommand === undefined ||
                effects.some((effect) => effect.adminPrunePageMatchesCommand !== true) ||
                !sameMultiset(adminPruneCommand.categories, adminPageCategories)
            );
        return (
            !sameMultiset(expected, actual) ||
            adminPageFailure ||
            (receiptIds !== undefined &&
                !sameMultiset(
                    receiptIds,
                    effects.map((effect) =>
                        row.receipt?.identityKind === 'logical-msg-id'
                            ? effect.outboxId
                            : effect.resourceId
                    )
                ))
        );
    });
}

function createDerivedEvidenceResult(input: DerivedEvidenceResultInput): ApiV1StateWriteEvidence {
    const naturalBoundedRetries = input.appInbox.filter(
        (row) =>
            row.status === 'COMPLETED' &&
            row.resultStatus === 'COMPLETED' &&
            row.attempts >= 2 &&
            row.attempts <= 5
    );
    const completedCount = input.appInbox.filter((row) => row.status === 'COMPLETED').length;
    const evidenceLimit = Math.max(0, Math.min(25, Math.trunc(input.spec.evidenceSampleLimit ?? 25)));
    const receiptOutboxIds = [...new Set(input.appInbox.flatMap((row) => row.outboxIds))].sort();
    return {
        source: 'postgres.resource_inbox+resource_inbox_results',
        selector: {
            match: input.spec.match,
            commandTypes: [...input.selectedTypes].sort(),
            commandIdPrefixes: input.selectedPrefixes
        },
        matchedAppInboxCount: input.appInbox.length,
        completedAppInboxCount: completedCount,
        failedAppInboxCount: input.appInbox.filter((row) => row.status === 'FAILED').length,
        completedAppInboxStatus: input.appInbox.length > 0 && completedCount === input.appInbox.length
            ? 'COMPLETED'
            : 'MIXED',
        atomicCompletionFailures: input.statusResultFailures + input.effectFailures.length,
        statusResultFailures: input.statusResultFailures,
        finalEffectFailureCount: input.effectFailures.length,
        finalEffectFailures: input.effectFailures.slice(0, evidenceLimit).map((row) => row.resourceId),
        finalEffectFailureEvidenceTruncated: input.effectFailures.length > evidenceLimit,
        intermediateMutationIntentCount: input.intermediateMutationIntents.length,
        intermediateMutationIntents: input.intermediateMutationIntents,
        appInbox: input.appInbox.slice(0, evidenceLimit),
        appInboxEvidenceTruncated: input.appInbox.length > evidenceLimit,
        receiptOutboxIdCount: receiptOutboxIds.length,
        receiptOutboxIds: receiptOutboxIds.slice(0, evidenceLimit),
        resourceOutboxCount: input.resourceOutbox.length,
        resourceOutbox: input.resourceOutbox.slice(0, evidenceLimit),
        resourceOutboxEvidenceTruncated: input.resourceOutbox.length > evidenceLimit,
        downstreamLinkedOutboxCount: input.downstreamOutbox.length,
        naturalBoundedRetryCount: naturalBoundedRetries.length,
        naturalBoundedRetries: naturalBoundedRetries.slice(0, evidenceLimit),
        naturalBoundedRetryObserved: naturalBoundedRetries.length > 0,
        naturalRetryEvidenceGap: naturalBoundedRetries.length === 0,
        ...(input.overdueRecoveryFixture
            ? { overdueRecoveryFixture: input.overdueRecoveryFixture }
            : {})
    };
}

function selectAppInboxEvidence({
    rawRows,
    commandEvidence,
    selectedTypes,
    selectedPrefixes
}: SelectAppInboxEvidenceInput): readonly ParsedInboxRow[] {
    const evidenceByPhysicalKey = new Map<string, PersistedCommandEvidence>();
    for (const evidence of commandEvidence) {
        const key = toPhysicalAppInboxKey(
            evidence.appInboxResourceId,
            evidence.appInboxTopicId,
            evidence.appInboxContextId
        );
        if (evidenceByPhysicalKey.has(key)) {
            throw new TypeError('Command evidence contains a duplicate physical AppInbox key');
        }
        evidenceByPhysicalKey.set(key, evidence);
    }
    return rawRows
        .map((row) =>
            parseApiV1StateWriteEvidenceRow(
                row,
                evidenceByPhysicalKey.get(
                    toPhysicalAppInboxKey(row.ri_resource_id, row.ri_topic_id, row.fk_ext_bank_id)
                )
            )
        )
        .filter(
            (row) =>
                (selectedTypes.size === 0 || selectedTypes.has(row.commandType)) &&
                (selectedPrefixes.length === 0 ||
                    row.commandIds.some((id) => selectedPrefixes.some((prefix) => id.startsWith(prefix))))
        );
}

function toPhysicalAppInboxKey(resourceId: string, topicId: string, contextId: string): string {
    return [resourceId, topicId, contextId].join('\0');
}

function findPersistedCommandEvidence(
    commandEvidence: readonly PersistedCommandEvidence[],
    row: Pick<ParsedInboxRow, 'resourceId' | 'topicId' | 'contextId'>
): PersistedCommandEvidence | undefined {
    return commandEvidence.find((evidence) =>
        evidence.appInboxResourceId === row.resourceId &&
        evidence.appInboxTopicId === row.topicId &&
        evidence.appInboxContextId === row.contextId
    );
}

interface RoomAccessCommand {
    readonly identity: RoomAccessEvidenceIdentity;
    readonly commandId: string;
}

function toRoomAccessByResourceId(
    commandEvidence: readonly PersistedCommandEvidence[]
): ReadonlyMap<string, RoomAccessCommand> {
    return new Map(
        commandEvidence.flatMap(({ roomAccessIdentity, receipt }) =>
            roomAccessIdentity && receipt
                ? [
                    [roomAccessIdentity.physicalKey.resourceId, {
                        identity: roomAccessIdentity,
                        commandId: receipt.commandId
                    }] as const
                ]
                : []
        )
    );
}

function toCommandIdByReceiptOutboxId(appInbox: readonly ParsedInboxRow[]): ReadonlyMap<string, string> {
    return new Map(
        appInbox.flatMap(({ receipt }) =>
            receipt ? receipt.outboxIds.map((outboxId) => [outboxId, receipt.commandId] as const) : []
        )
    );
}

function resolveCanonicalEffect(
    row: OutboxRow,
    access: RoomAccessCommand | undefined,
    commandIdByReceiptOutboxId: ReadonlyMap<string, string>
): CanonicalOutboxEffect | undefined {
    if (access && matchesRoomAccessEffect(row, access.identity)) {
        return { commandId: access.commandId, effectKind: 'room-access', outboxId: access.identity.sourceMessageId };
    }
    if (isCoMemberViewRow(row)) {
        return toCoMemberViewEffect(row, commandIdByReceiptOutboxId.get(row.ri_resource_id));
    }
    return canonicalEffect(row);
}

function linkOutboxEvidence(
    appInbox: readonly ParsedInboxRow[],
    rawOutboxRows: readonly OutboxRow[],
    commandEvidence: readonly PersistedCommandEvidence[]
): readonly LinkedOutboxEvidence[] {
    const inboxByCommandId = new Map(
        appInbox.flatMap((row) => row.commandIds.map((commandId) => [commandId, row] as const))
    );
    const accessByResourceId = toRoomAccessByResourceId(commandEvidence);
    const commandIdByReceiptOutboxId = toCommandIdByReceiptOutboxId(appInbox);
    return rawOutboxRows.flatMap((row) => {
        const canonical = resolveCanonicalEffect(
            row,
            accessByResourceId.get(row.ri_resource_id),
            commandIdByReceiptOutboxId
        );
        if (!canonical) {
            return [];
        }
        const command = inboxByCommandId.get(canonical.commandId);
        if (!command) {
            return [];
        }
        const adminPruneCommand = findPersistedCommandEvidence(commandEvidence, command)?.adminPruneCommand;
        return [toLinkedOutboxEvidence({ row, canonical, command, adminPruneCommand })];
    });
}

interface LinkedOutboxEvidenceInput {
    readonly row: OutboxRow;
    readonly canonical: CanonicalOutboxEffect;
    readonly command: ParsedInboxRow;
    readonly adminPruneCommand: PersistedCommandEvidence['adminPruneCommand'];
}

function toLinkedOutboxEvidence(
    { row, canonical, command, adminPruneCommand }: LinkedOutboxEvidenceInput
): LinkedOutboxEvidence {
    const pageMatchesCommand = canonical.adminPrunePage !== undefined &&
        adminPruneCommand !== undefined &&
        adminPrunePageMatchesCommand(canonical.adminPrunePage, adminPruneCommand);
    return {
        resourceId: row.ri_resource_id,
        outboxId: canonical.outboxId,
        topicId: row.ri_topic_id,
        typeId: row.ri_type_id,
        status: row.ri_status,
        commandId: canonical.commandId,
        appInboxResourceId: command.resourceId,
        appInboxTopicId: command.topicId,
        appInboxContextId: command.contextId,
        effectKind: canonical.effectKind,
        ...(canonical.adminPrunePage === undefined
            ? {}
            : {
                adminPrunePageCategory: canonical.adminPrunePage.category,
                adminPrunePageMatchesCommand: pageMatchesCommand
            }),
        stage: canonical.effectKind === 'rtc-topology-recompute' && command.commandType.startsWith('GROUP_')
            ? 'downstream'
            : 'direct'
    };
}

function adminPrunePageMatchesCommand(
    page: AdminPrunePageWork,
    command: NonNullable<PersistedCommandEvidence['adminPruneCommand']>
): boolean {
    const expectedAppData = page.category === 'app-data' ? command.appData : null;
    return page.jobId === command.jobId &&
        command.categories.includes(page.category) &&
        page.requestedBy === command.requestedBy &&
        page.requestedSessionId === command.requestedSessionId &&
        page.capturedAtEpochMs === command.capturedAtEpochMs &&
        page.expireAtEpochMs >= command.expireAtEpochMs &&
        page.pageSize === command.pageSize &&
        page.afterCursor === null &&
        page.pageIndex === 0 &&
        page.appData?.namespace === expectedAppData?.namespace &&
        page.appData?.storeName === expectedAppData?.storeName;
}
