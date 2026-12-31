import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type {
    RallarCrdtAdminReadRepository,
    RallarCrdtCatchUpRequestEnvelope,
    RallarCrdtCatchUpResponseEnvelope,
    RallarCrdtDocumentRef,
    RallarCrdtDocumentTypePolicy,
    RallarCrdtOperationKind,
    RallarCrdtSyncRequestEnvelope,
    RallarCrdtSyncResponseEnvelope,
    RallarCrdtUpdateEnvelope,
    RallarCrdtValidationOptions
} from '@shared/crdt/mod.ts';
import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';

import type { RallarServerWsFanout } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import type { RallarServerWsTopicDefinition } from '../../websocket/router/rallar-server-ws-router-contracts.ts';
import type { RallarServerWsRouter } from '../../websocket/router/rallar-server-ws-router.ts';

export const RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES = 16 * 1024;
export const RALLAR_CRDT_SERVER_DEFAULT_MAX_SYNC_BYTES = 64 * 1024;

export type RallarCrdtServerEnvelopeKind =
    | 'update'
    | 'sync-request'
    | 'sync-response'
    | 'catch-up-request'
    | 'catch-up-response';

export type RallarCrdtServerTopicScope = 'room' | 'app';

export interface RallarCrdtServerTrustedMetadata {
    readonly senderId: string;
    readonly sessionId: string;
    readonly claimedActorId?: string;
    readonly claimedSessionId?: string;
    readonly receivedAtEpochMs: number;
    readonly topicId: string;
    readonly typeId: string;
    readonly roomId?: string;
    readonly roomRef?: GroupRef;
}

export type RallarCrdtServerAcceptedEnvelope =
    | Readonly<{
        kind: 'update';
        envelope: RallarCrdtUpdateEnvelope;
        trusted: RallarCrdtServerTrustedMetadata;
        raw: ALMessage;
    }>
    | Readonly<{
        kind: 'sync-request';
        envelope: RallarCrdtSyncRequestEnvelope;
        trusted: RallarCrdtServerTrustedMetadata;
        raw: ALMessage;
    }>
    | Readonly<{
        kind: 'sync-response';
        envelope: RallarCrdtSyncResponseEnvelope;
        trusted: RallarCrdtServerTrustedMetadata;
        raw: ALMessage;
    }>
    | Readonly<{
        kind: 'catch-up-request';
        envelope: RallarCrdtCatchUpRequestEnvelope;
        trusted: RallarCrdtServerTrustedMetadata;
        raw: ALMessage;
    }>
    | Readonly<{
        kind: 'catch-up-response';
        envelope: RallarCrdtCatchUpResponseEnvelope;
        trusted: RallarCrdtServerTrustedMetadata;
        raw: ALMessage;
    }>;

export interface RallarCrdtServerMutationIngress {
    readonly enqueueUpdate: (
        accepted: Extract<RallarCrdtServerAcceptedEnvelope, { kind: 'update'; }>
    ) => Promise<void>;
}

export interface RallarCrdtServerDocumentAuthorizationInput {
    readonly kind: RallarCrdtServerEnvelopeKind;
    readonly document: RallarCrdtDocumentRef;
    readonly envelope: RallarCrdtServerAcceptedEnvelope['envelope'];
    readonly trusted: RallarCrdtServerTrustedMetadata;
    readonly raw: ALMessage;
}

export interface RallarCrdtServerTopicBridgeOptions {
    readonly allowedDocumentTypes?: readonly string[];
    readonly allowedSchemaVersions?: readonly number[];
    readonly allowedOperationKinds?: readonly RallarCrdtOperationKind[];
    readonly maxUpdateBytes?: number;
    readonly maxSyncBytes?: number;
    readonly validation?: RallarCrdtValidationOptions;
    readonly fanout?: RallarServerWsFanout;
    readonly allowAppDocuments?: boolean;
    readonly allowPrincipalDocuments?: boolean;
    readonly logRepository?: Pick<RallarCrdtAdminReadRepository, 'listAfter' | 'readSnapshot'>;
    readonly mutationIngress?: RallarCrdtServerMutationIngress;
    readonly policies?: readonly RallarCrdtDocumentTypePolicy[];
    /** The client id the sender's session is signed in as; a principal document's peer frames go to its sessions only. */
    readonly readSenderPrincipalId?: (
        trusted: RallarCrdtServerTrustedMetadata
    ) => Promise<string | undefined>;
    readonly authorizeDocument?: (
        input: RallarCrdtServerDocumentAuthorizationInput
    ) => boolean | Promise<boolean>;
    readonly onAcceptedEnvelope?: (
        accepted: RallarCrdtServerAcceptedEnvelope
    ) => void | Promise<void>;
}

export interface RallarCrdtServerTopicBridge {
    readonly topicIds: readonly string[];
    readonly definitions: readonly RallarServerWsTopicDefinition<JsonWireValue>[];
}

export type RallarCrdtServerWsTopicInstaller = Pick<RallarServerWsRouter, 'defineTopic' | 'on' | 'proxy'>;

export interface RallarCrdtServerLiveValidationContext {
    readonly topicId: string;
    readonly typeId: string;
    readonly roomId?: string;
    readonly roomRef?: GroupRef;
}

/** The most bytes of an update the server takes, both as it is sent and as it is stored. */
export function toRallarCrdtServerMaxUpdateBytes(
    options: Pick<RallarCrdtServerTopicBridgeOptions, 'maxUpdateBytes'>
): number {
    return options.maxUpdateBytes ?? RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES;
}
