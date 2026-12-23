import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { toALOutboundAdmittedConnectionsWithin } from '@shared/alm/outbound/admission/admitted-connections/al-outbound-admitted-connections.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { DEFAULT_STATE_WORKSPACE_ID, type StateScope } from '@shared/api/state-types.ts';
import {
    RALLAR_CRDT_APPEND_RESPONSE_TYPE_ID,
    RALLAR_CRDT_UPDATE_TYPE_ID,
    type RallarCrdtDocumentRef
} from '@shared/crdt/mod.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import {
    computeAppOutboxInsert,
    computeWsOutboxInsert,
    type AppOutboxInsert
} from '../../app-outbox/app-outbox-insert.ts';
import type { WsOutboxProvenance } from '../../websocket/outbox/ws-outbox-provenance.ts';
import type {
    CrdtAppendCommand,
    CrdtMutationCommand,
    CrdtMutationPublicationAuthority,
    CrdtMutationRead
} from './crdt-mutation-contracts.ts';

export interface ComputeCrdtOutboxWritesInput {
    readonly command: CrdtMutationCommand;
    readonly read: CrdtMutationRead;
    readonly entries: readonly ResourceEntry[];
}

export function computeCrdtOutboxWrites(input: ComputeCrdtOutboxWritesInput): readonly AppOutboxInsert[] {
    const { command, read, entries } = input;
    return entries.map((entry) => {
        if (entry.typeId !== EnqueuedType.WS_OUTBOX) {
            return computeAppOutboxInsert(entry);
        }
        if (command.operation !== 'append') {
            throw new TypeError('Only a CRDT append publishes over WS');
        }
        const message = decodePersistedALMessage(entry.resource);
        const target = toCrdtOutboxProvenanceTarget(command, message, read.publicationAuthority);
        return computeWsOutboxInsert({
            entry,
            admissionNamespace: null,
            provenance: {
                message,
                producerKind: 'crdt',
                target,
                expiresAtMs: entry.audit.expiryTs.epochMilliseconds,
                ...toALOutboundAdmittedConnectionsWithin(
                    read.publicationAuthority?.admittedConnections,
                    'admittedAudience' in target ? target.admittedAudience : undefined
                )
            }
        });
    });
}

function toCrdtOutboxProvenanceTarget(
    command: CrdtAppendCommand,
    message: ALMessage,
    authority: CrdtMutationPublicationAuthority | null
): WsOutboxProvenance['target'] {
    if (authority !== null) {
        assertCrdtPublicationAuthority(command, authority);
    }
    const targets = message.targets;
    if (message.payload.typeId === RALLAR_CRDT_APPEND_RESPONSE_TYPE_ID) {
        if (targets?.mode !== 'unicast' || targets.toPeerId !== command.actor.sessionId) {
            throw new TypeError('CRDT reply target differs from its authenticated sender session');
        }
        return {
            kind: 'scoped-unicast',
            peerId: command.actor.sessionId,
            scope: toStateScope(command.document),
            admittedAudience: [command.actor.sessionId]
        };
    }
    if (message.payload.typeId !== RALLAR_CRDT_UPDATE_TYPE_ID || authority === null) {
        throw new TypeError('CRDT WS fanout requires an accepted update and its authorized audience');
    }
    if (command.document.scope === 'room' && command.document.roomRef) {
        if (
            targets?.mode !== 'broadcast' || targets.scope !== 'room' ||
            !targets.groupRef || !isSameGroupRef(targets.groupRef, command.document.roomRef)
        ) {
            throw new TypeError('CRDT room fanout differs from the authorized room');
        }
        return {
            kind: 'scoped-room-broadcast',
            groupRef: command.document.roomRef,
            admittedAudience: authority.admittedAudience
        };
    }
    if (command.document.scope === 'principal' && command.document.principalId) {
        if (
            targets?.mode !== 'broadcast' || targets.scope !== 'principal' ||
            targets.principalRef?.principalId !== command.document.principalId
        ) {
            throw new TypeError('CRDT principal fanout differs from the authorized principal');
        }
        return {
            kind: 'scoped-principal-broadcast',
            principalRef: { ...authority.recipientScope, principalId: command.document.principalId },
            admittedAudience: authority.admittedAudience
        };
    }
    if (command.document.scope === 'app' && targets?.mode === 'broadcast' && targets.scope === 'world') {
        return { kind: 'scoped-world-broadcast', scope: authority.recipientScope };
    }
    throw new TypeError('CRDT fanout target differs from its authorized document');
}

function assertCrdtPublicationAuthority(command: CrdtAppendCommand, authority: CrdtMutationPublicationAuthority): void {
    const scope = toStateScope(command.document);
    if (
        authority.recipientScope.applicationId !== scope.applicationId ||
        authority.recipientScope.workspaceId !== scope.workspaceId ||
        !authority.admittedAudience.includes(command.actor.sessionId)
    ) {
        throw new TypeError('CRDT publication authority differs from the authorized document or actor session');
    }
}

function toStateScope(document: RallarCrdtDocumentRef): StateScope {
    return {
        applicationId: document.applicationId,
        workspaceId: document.workspaceId ?? DEFAULT_STATE_WORKSPACE_ID
    };
}
