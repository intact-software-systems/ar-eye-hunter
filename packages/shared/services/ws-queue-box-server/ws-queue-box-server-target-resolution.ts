import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { JsonWebSocketServer } from '../../websocket/json-web-socket-server.ts';
import type { WsServerResolvedRecipient, WsServerTargetResolver } from './ws-queue-box-server-contracts.ts';

export namespace WsQueueBoxServerTargetResolution {
    export interface Dependencies {
        readonly socket: JsonWebSocketServer;
        readonly targetResolver: WsServerTargetResolver;
    }
}

export class WsQueueBoxServerTargetResolution {
    readonly #socket: JsonWebSocketServer;
    readonly #targetResolver: WsServerTargetResolver;

    constructor(dependencies: WsQueueBoxServerTargetResolution.Dependencies) {
        this.#socket = dependencies.socket;
        this.#targetResolver = dependencies.targetResolver;
    }

    getConnectionGeneration(connectionId: string): string | undefined {
        return this.#socket.connections.get(connectionId)?.generationId;
    }

    /** The generations of the connections open here that a message to `peerId` is written to. */
    resolveOpenPeerGenerations(message: ALMessage, peerId: string): readonly string[] {
        return this.resolvePeerRecipients(peerId, message).flatMap(({ connectionId }) => {
            const connection = this.#socket.connections.get(connectionId);
            return connection?.isOpen === true ? [connection.generationId] : [];
        });
    }

    /** Whether the socket this process holds for a session is open and of the generation a send observed for it. */
    isOpenSessionGeneration(sessionId: string, generationId: string | undefined): boolean {
        const connection = this.#socket.connections.get(sessionId);
        return connection?.isOpen === true && connection.generationId === generationId;
    }

    resolveCapturedSessionRecipients(
        message: ALMessage,
        sessionIds: readonly string[]
    ): readonly WsServerResolvedRecipient[] {
        const excluded = message.targets?.mode === 'broadcast' ? message.targets.exceptPeerIds : undefined;
        return [...new Set(sessionIds)]
            .filter((sessionId) => this.#socket.connections.get(sessionId)?.isOpen && !excluded?.includes(sessionId))
            .map((sessionId) => ({ peerId: sessionId, connectionId: sessionId }));
    }

    /**
     * A granted topic's message reaches only the audience frozen at its admission (D487): `resolveOutboundRecipients`
     * and `resolveInboundRecipients` resolve nobody for it from its targets, whichever callbacks the resolver supplies.
     */
    requiresFrozenAudience(message: ALMessage): boolean {
        return this.#targetResolver.requiresFrozenAudience(message);
    }

    /** Whether a send planned now would reach a frozen audience that no re-check judged at this attempt (D498). */
    isUnjudgedFrozenAudience(message: ALMessage, audienceJudged: boolean): boolean {
        return !audienceJudged && this.requiresFrozenAudience(message);
    }

    /**
     * The captured sessions with a socket open here; nobody when the caller found the audience frozen and unjudged at
     * this attempt (D498).
     */
    resolveJudgedSessionRecipients(
        message: ALMessage,
        sessionIds: readonly string[],
        unjudgedFrozenAudience: boolean
    ): readonly WsServerResolvedRecipient[] {
        return unjudgedFrozenAudience ? [] : this.resolveCapturedSessionRecipients(message, sessionIds);
    }

    resolvePeerIdForConnection(connectionId: string, message: ALMessage): string | undefined {
        return this.#targetResolver.resolvePeerIdForConnection
            ? this.#targetResolver.resolvePeerIdForConnection(connectionId, message)
            : connectionId;
    }

    resolveOutboundRecipients(message: ALMessage): readonly WsServerResolvedRecipient[] {
        const targets = message.targets;
        if (!targets || this.requiresFrozenAudience(message)) {
            return [];
        }

        switch (targets.mode) {
            case 'unicast':
                return this.resolvePeerRecipients(targets.toPeerId, message);
            case 'multicast':
                return deduplicateRecipients(
                    this.#targetResolver.resolveGroupRecipients?.(
                        targets.groupRef.groupId,
                        message
                    ) ?? []
                );
            case 'broadcast': {
                const recipients = this.#targetResolver.resolveBroadcastRecipients?.(
                    targets.scope,
                    message
                ) ?? this.toDefaultBroadcastRecipients(targets.exceptPeerIds);
                const senderId = targets.scope === 'world' ? message.id.senderId : undefined;
                return deduplicateRecipients(
                    recipients.filter(
                        (recipient) =>
                            !targets.exceptPeerIds?.includes(recipient.peerId) && recipient.peerId !== senderId
                    )
                );
            }
        }
    }

    resolveInboundRecipients(message: ALMessage): readonly WsServerResolvedRecipient[] {
        const targets = message.targets;
        if (!targets || this.requiresFrozenAudience(message)) {
            return [];
        }

        switch (targets.mode) {
            case 'unicast':
                return deduplicateRecipients(
                    this.#targetResolver.resolvePeerRecipients?.(
                        targets.toPeerId,
                        message
                    ) ?? []
                );
            case 'multicast':
                return deduplicateRecipients(
                    this.#targetResolver.resolveGroupRecipients?.(
                        targets.groupRef.groupId,
                        message
                    ) ?? []
                );
            case 'broadcast':
                return deduplicateRecipients(
                    this.#targetResolver.resolveBroadcastRecipients?.(
                        targets.scope,
                        message
                    ).filter(
                        (recipient) => !targets.exceptPeerIds?.includes(recipient.peerId)
                    ) ?? []
                );
        }
    }

    resolveRepairRecipients(
        message: ALMessage,
        peerIds: readonly string[]
    ): readonly WsServerResolvedRecipient[] {
        if (peerIds.length === 0) {
            return [];
        }

        const requested = new Set(peerIds);
        return this.resolveOutboundRecipients(message).filter((recipient) => requested.has(recipient.peerId));
    }

    private resolvePeerRecipients(
        peerId: string,
        message: ALMessage
    ): readonly WsServerResolvedRecipient[] {
        return this.#targetResolver.resolvePeerRecipients
            ? deduplicateRecipients(this.#targetResolver.resolvePeerRecipients(peerId, message))
            : [{ peerId, connectionId: peerId }];
    }

    private toDefaultBroadcastRecipients(
        exceptPeerIds?: readonly string[]
    ): readonly WsServerResolvedRecipient[] {
        return [...this.#socket.connections.values()]
            .filter((connection) => connection.isOpen && !exceptPeerIds?.includes(connection.id))
            .map((connection) => ({
                peerId: connection.id,
                connectionId: connection.id
            }));
    }
}

function deduplicateRecipients(
    recipients: readonly WsServerResolvedRecipient[]
): readonly WsServerResolvedRecipient[] {
    const byConnectionId = new Map<string, WsServerResolvedRecipient>();
    for (const recipient of recipients) {
        byConnectionId.set(recipient.connectionId, recipient);
    }
    return [...byConnectionId.values()];
}
