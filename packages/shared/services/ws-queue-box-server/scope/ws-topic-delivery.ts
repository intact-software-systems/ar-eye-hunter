import { type ConnectionContext, type JsonWebSocketServer, JsonWebSocketDroppedFrameError } from '../../../websocket/json-web-socket-server.ts';

export namespace WsTopicDelivery {
    export interface Write {
        (evidence?: JsonWebSocketServer.SendEvidence): number;
    }
    export interface Authorize {
        (encoded: string): Promise<Write | undefined>;
    }
}

/** A room can restrict delivery of one topic on one admitted connection. */
export class WsTopicDelivery {
    private readonly topics = new Map<string, WeakMap<ConnectionContext, WsTopicDelivery.Authorize>>();

    restrict(topic: string, connection: ConnectionContext, authorize: WsTopicDelivery.Authorize): void {
        const recipients = this.topics.get(topic) ?? new WeakMap<ConnectionContext, WsTopicDelivery.Authorize>();
        recipients.set(connection, authorize);
        this.topics.set(topic, recipients);
    }

    has(topic: string): boolean {
        return this.topics.has(topic);
    }

    restriction(topic: string, connection: ConnectionContext | undefined): WsTopicDelivery.Authorize | undefined {
        return connection && this.topics.get(topic)?.get(connection);
    }

    static send(write: WsTopicDelivery.Write, connectionId: string, evidence?: JsonWebSocketServer.SendEvidence): void {
        if (write(evidence) === 0) throw new JsonWebSocketDroppedFrameError(connectionId);
    }
}
