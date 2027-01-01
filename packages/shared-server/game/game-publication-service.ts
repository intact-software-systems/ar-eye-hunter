import {
    decodeGamePublicationIntent,
    decodeGamePublicationResult,
    isGamePublicationId,
    type GamePublicationIntent
} from '@shared/api/discovery/game-publication.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import { isApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';

import type { RoomGuestRequest } from '@shared/api/room-guests/room-guest-seat.ts';
import { authorizationDenied } from '../http/request-auth-service.ts';
import type { PSqlSql } from '../postgres/p-sql-sql.ts';
import type { RallarServerAppInbox } from '../rallar-server/rallar-server-app-inbox.ts';
import type { AppInboxMessageContext } from '../rallar-system/app-inbox/app-inbox-contracts.ts';
import { validateComputedProjection } from '../rallar-system/computed-data-validation.ts';
import {
    writeObservedGroupAuthority,
    type ObservedGroupAuthority
} from '../rallar-system/group-state/persistence/aggregate/observed-group-authority.ts';
import { computeSha256CanonicalJson } from '../rallar-system/protocol/compute-sha256-canonical-json.ts';
import { encodeJsonWireValue, type JsonWireValue } from '../rallar-system/protocol/json-wire-identity.ts';
import {
    computeRuntimeStateConditionalWrite,
    type RuntimeStateConditionalWrite
} from '../runtime-state/compute-runtime-state-conditional-write.ts';
import {
    computeRuntimeStateObservations,
    type RuntimeStateObservations
} from '../runtime-state/observation/runtime-state-observation.ts';
import { RuntimeStateWriteConflictError } from '../runtime-state/optimistic-runtime-state-write.ts';
import { readRuntimeStateObservationsCurrent } from '../runtime-state/postgres/read-runtime-state-observations-current.ts';
import { writeRuntimeStateConditional } from '../runtime-state/postgres/write-runtime-state-conditional.ts';
import {
    readPublicationAudience,
    type PublicationAccount,
    type PublicationAudience
} from './game-publication-audience.ts';
import { computePublicationChange } from './game-publication-policy.ts';
import { readPlayerPublication, type PublicationReaderDependencies } from './game-publication-reader.ts';
import { GAME_PUBLICATIONS_NAMESPACE } from './persistence/game-publication-record.ts';

interface PublicationCommand {
    readonly groupId: string;
    readonly clientId: string;
    readonly sessionId: string;
    readonly account: PublicationAccount | null;
    readonly requestId: string;
    readonly id: string | null;
    readonly intent: GamePublicationIntent;
}

interface PublicationReceipt {
    readonly requestId: string;
    readonly error: string | null;
}

interface PublicationMutation {
    readonly guard: ObservedGroupAuthority;
    readonly observations: RuntimeStateObservations;
    readonly storage: RuntimeStateConditionalWrite;
    readonly deadline: number;
}

interface PublicationComputed {
    readonly receipt: PublicationReceipt;
    readonly mutation: PublicationMutation | null;
}

export interface GamePublicationServiceDependencies extends PublicationReaderDependencies {
    readonly appInbox: RallarServerAppInbox;
    readonly createId: () => string;
}

export class GamePublicationService {
    private readonly dependencies: GamePublicationServiceDependencies;
    private readonly operation: RallarServerAppInbox.Operation<PublicationCommand, PublicationReceipt>;

    constructor(dependencies: GamePublicationServiceDependencies) {
        this.dependencies = dependencies;
        const { scope, appInbox, createId } = dependencies;
        this.operation = appInbox.register<PublicationCommand, PublicationReceipt>({
            type: `app:${scope.applicationId}:publication`,
            decodeEnvelope: ({ data }) => decodePublicationCommand(data),
            encodeEnvelope: (command) => ({ data: encodeJsonWireValue(command) }),
            toBinding: (command) => ({
                contextId: computeSha256CanonicalJson([scope.workspaceId, command.groupId, command.sessionId]),
                resourceId: command.requestId
            }),
            toLogicalCommand: (command) => encodeJsonWireValue({ ...command, id: null }),
            materialize: (command) => ({ ...command, id: createId() }),
            encodeResult: (result) => ({ ...result }),
            decodeResult: decodePublicationReceipt,
            writeQueuedCommand: (command, context) => this.changePublication(command, context)
        });
    }

    async submit(
        guest: RoomGuestRequest,
        account: PublicationAccount | null,
        request: { requestId: string; traceId: string; intent: GamePublicationIntent; }
    ) {
        const { requestId, traceId, intent } = request;
        const { roomRef, clientId, sessionId } = guest;
        if (!await readPlayerPublication(this.dependencies, guest)) {
            throw authorizationDenied('No active game to publish.');
        }
        const proof = account && {
            clientId: account.clientId,
            sessionId: account.sessionId,
            issuedAtEpochMs: account.issuedAtEpochMs,
            expiresAtEpochMs: account.expiresAtEpochMs
        };
        return this.operation.submit({
            traceId,
            command: { groupId: roomRef.groupId, clientId, sessionId, account: proof, requestId, id: null, intent }
        });
    }

    private async changePublication(command: PublicationCommand, context: AppInboxMessageContext<PublicationReceipt>) {
        const { groupId, clientId, sessionId, account } = command;
        const { scope, appInbox } = this.dependencies;
        const roomRef = { applicationId: scope.applicationId, workspaceId: scope.workspaceId, groupId };
        const read = await readPlayerPublication(this.dependencies, { roomRef, clientId, sessionId });
        const players = read && read.record?.occurrence === read.game.match.occurrence
            ? read.record.consents.map((row) => row.principalId)
            : [];
        const audience = account && await readPublicationAudience(this.dependencies, account, players);
        const computed = computePublicationMutation(command, read, audience);
        const issues = validateComputedProjection(
            computePublicationMutation(command, read, audience),
            computed,
            'publication'
        );
        if (issues.length) {
            throw issues[0].cause;
        }
        return appInbox.commit(context, computed.receipt, {
            validBeforeEpochMs: computed.mutation?.deadline ?? null,
            timing: null,
            write: (transaction) => writePublication(transaction, computed.mutation)
        });
    }
}

function computePublicationMutation(
    command: PublicationCommand,
    read: Awaited<ReturnType<typeof readPlayerPublication>>,
    audience: PublicationAudience | null
): PublicationComputed {
    const { requestId, sessionId, intent, account, id } = command;
    if (!read || !id || audience && !audience.permitted) {
        return { receipt: { requestId, error: 'Publication unavailable.' }, mutation: null };
    }
    const { game, entry, record } = read;
    const change = computePublicationChange(game.match, record, {
        sessionId,
        principalId: account?.clientId ?? null,
        intent,
        id
    });
    if (!change.right) {
        return { receipt: { requestId, error: change.left! }, mutation: null };
    }
    const row = {
        namespace: GAME_PUBLICATIONS_NAMESPACE,
        key: game.match.key,
        value: JSON.stringify(change.right),
        expireAtTimestamp: game.expireAtTimestamp
    };
    const storage = computeRuntimeStateConditionalWrite(
        entry
            ? { ...row, operation: 'update', expectedRevision: entry.revision }
            : { ...row, operation: 'insert' }
    );
    return {
        receipt: { requestId, error: null },
        mutation: {
            guard: game.guard,
            observations: computeRuntimeStateObservations(audience?.observations ?? []),
            storage,
            deadline: Math.min(game.deadline, audience?.deadline ?? game.deadline)
        }
    };
}

async function writePublication(transaction: PSqlSql, mutation: PublicationMutation | null) {
    if (mutation) {
        await writeObservedGroupAuthority(transaction, mutation.guard);
        const result = await writeRuntimeStateConditional(transaction, mutation.storage);
        if (
            result.status === 'conflict' ||
            !await readRuntimeStateObservationsCurrent(transaction, mutation.observations)
        ) {
            throw new RuntimeStateWriteConflictError();
        }
    }
}

function decodePublicationCommand(raw: JsonWireValue): PublicationCommand {
    const value = requireRecord(raw, 'Publication');
    requireExactKeys(
        value,
        ['groupId', 'clientId', 'sessionId', 'requestId', 'id', 'intent', 'account'],
        'Publication'
    );
    const { groupId, clientId, sessionId, requestId, id } = value;
    requireString(groupId, 'Room');
    requireString(clientId, 'Guest');
    requireString(sessionId, 'Seat');
    const intent = decodeGamePublicationIntent(value.intent);
    const account = value.account === null ? null : decodeAccount(value.account);
    if (
        typeof requestId !== 'string' || !isApiMutationRequestId(requestId) ||
        id !== null && !isGamePublicationId(id) ||
        (intent.action === 'consent' || intent.action === 'publish') !== !!account
    ) {
        throw new TypeError('Invalid publication request');
    }
    return { groupId, clientId, sessionId, requestId, id, intent, account };
}

function decodeAccount(raw: unknown): PublicationAccount {
    const account = requireRecord(raw, 'Publication proof');
    requireExactKeys(account, ['clientId', 'sessionId', 'issuedAtEpochMs', 'expiresAtEpochMs'], 'Publication proof');
    const { clientId, sessionId, issuedAtEpochMs, expiresAtEpochMs } = account;
    requireString(clientId, 'Account');
    requireString(sessionId, 'Session');
    requireEpoch(issuedAtEpochMs, 'Issue time');
    requireEpoch(expiresAtEpochMs, 'Expiry time');
    return { clientId, sessionId, issuedAtEpochMs, expiresAtEpochMs };
}

function decodePublicationReceipt(raw: JsonWireValue, command: PublicationCommand): PublicationReceipt {
    const { requestId, ...result } = requireRecord(raw, 'Publication result');
    if (requestId !== command.requestId) {
        throw new TypeError('Invalid publication receipt');
    }
    return { requestId, ...decodeGamePublicationResult(result) };
}
