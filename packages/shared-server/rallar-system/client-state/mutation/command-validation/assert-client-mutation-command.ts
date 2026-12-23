import { decodeALTraceId } from '@shared/al-contracts/trace/al-trace-id.ts';

import type { ValidationRecord } from '../../../protocol/validation-value.ts';
import { requireEnum } from '../../validation/client-enum-validation.ts';
import { rejectClientMutation } from '../../validation/client-mutation-rejection.ts';
import { decodeClientValidationRecord, requireExactKeys } from '../../validation/client-record-validation.ts';
import {
    requireNonEmptyString,
    requireNullableNonEmptyString,
    requireSha256
} from '../../validation/client-string-validation.ts';
import { requirePositiveSafeInteger, requireTimestamp } from '../../validation/client-timestamp-validation.ts';
import { validateClientPrincipalRef } from '../../validation/validate-client-principal-ref.ts';
import {
    CLIENT_MUTATION_OPERATIONS,
    type ClientMutationAuthority,
    type ClientMutationCommand,
    type ClientMutationFacts
} from '../client-mutation-contracts.ts';
import { assertClientMutationOperationInput } from './assert-client-mutation-operation-input.ts';

export function assertClientMutationCommand(
    command: unknown
): asserts command is ClientMutationCommand {
    const value = decodeClientValidationRecord(command, 'Client mutation command');
    const operation = value.operation;
    requireEnum(operation, CLIENT_MUTATION_OPERATIONS, 'Client mutation command operation');
    requireNonEmptyString(value.commandId, 'Client mutation commandId');
    requireNullableNonEmptyString(value.requestId, 'Client mutation requestId');
    validateClientPrincipalRef(value.aggregateRef, 'Client mutation aggregateRef');
    assertClientMutationFacts(value.facts);
    assertClientMutationAuthority(value.authority);
    const input = decodeClientValidationRecord(value.input, 'Client mutation input');
    assertClientMutationOperationInput({
        operation,
        input,
        commandRoot: value
    });
}

export function assertClientMutationFacts(facts: unknown): asserts facts is ClientMutationFacts {
    const value = decodeClientValidationRecord(facts, 'Client mutation facts');
    requireExactKeys(
        value,
        [
            'nowEpochMs',
            'serviceId',
            'wsOutboundAdmissionNamespace',
            'eventId',
            'commandHash',
            'attemptCount',
            'inboxRowNumber',
            'expireAtEpochMs',
            'disconnectedSessionRetentionMs',
            'traceId'
        ],
        'Client mutation facts'
    );
    requireTimestamp(value.nowEpochMs, 'Client mutation facts.nowEpochMs');
    requireNonEmptyString(value.serviceId, 'Client mutation facts.serviceId');
    requireNonEmptyString(value.wsOutboundAdmissionNamespace, 'Client mutation facts.wsOutboundAdmissionNamespace');
    requireNonEmptyString(value.eventId, 'Client mutation facts.eventId');
    requireSha256(value.commandHash, 'Client mutation facts.commandHash');
    requirePositiveSafeInteger(value.attemptCount, 'Client mutation facts.attemptCount');
    requirePositiveSafeInteger(value.inboxRowNumber, 'Client mutation facts.inboxRowNumber');
    requireTimestamp(value.expireAtEpochMs, 'Client mutation facts.expireAtEpochMs');
    requirePositiveSafeInteger(
        value.disconnectedSessionRetentionMs,
        'Client mutation facts.disconnectedSessionRetentionMs'
    );
    if (decodeALTraceId(value.traceId).left !== undefined) {
        rejectClientMutation('Client mutation facts.traceId is invalid');
    }
    if (value.expireAtEpochMs <= value.nowEpochMs) {
        rejectClientMutation('Client mutation facts.expireAtEpochMs must follow nowEpochMs');
    }
}

function assertClientMutationAuthority(authority: unknown): asserts authority is ClientMutationAuthority {
    const value = decodeClientValidationRecord(authority, 'Client mutation authority');
    if (value.kind === 'issued-session') {
        assertIssuedSessionAuthority(value);
        return;
    }
    if (value.kind === 'system') {
        requireExactKeys(
            value,
            ['kind', 'version', 'serviceId', 'operation'],
            'Client mutation system authority'
        );
        if (value.version !== 1 || value.operation !== 'expireSession') {
            rejectClientMutation('Client mutation system authority is invalid');
        }
        requireNonEmptyString(value.serviceId, 'Client mutation authority.serviceId');
        return;
    }
    rejectClientMutation('Client mutation authority kind is invalid');
}

function assertIssuedSessionAuthority(value: ValidationRecord): void {
    requireExactKeys(
        value,
        [
            'kind',
            'version',
            'principalId',
            'sessionId',
            'sessionIssuedAtEpochMs',
            'sessionExpiresAtEpochMs',
            'applicationId',
            'workspaceId',
            'operation'
        ],
        'Client mutation issued-session authority'
    );
    if (
        value.version !== 1 ||
        value.operation === 'expireSession'
    ) {
        rejectClientMutation('Client mutation issued-session authority is invalid');
    }
    requireEnum(
        value.operation,
        CLIENT_MUTATION_OPERATIONS,
        'Client mutation issued-session authority operation'
    );
    for (const field of ['principalId', 'sessionId', 'applicationId', 'workspaceId'] as const) {
        requireNonEmptyString(value[field], `Client mutation authority.${field}`);
    }
    requireTimestamp(
        value.sessionIssuedAtEpochMs,
        'Client mutation authority.sessionIssuedAtEpochMs'
    );
    requireTimestamp(
        value.sessionExpiresAtEpochMs,
        'Client mutation authority.sessionExpiresAtEpochMs'
    );
    if (value.sessionExpiresAtEpochMs <= value.sessionIssuedAtEpochMs) {
        rejectClientMutation('Client mutation authority expiry must follow issuance');
    }
}
