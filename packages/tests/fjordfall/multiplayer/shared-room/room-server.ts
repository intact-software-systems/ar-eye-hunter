import { InMemoryRallarCrdtLogRepository } from '@shared-server/rallar-system/crdt/persistence/in-memory-crdt-log-repository.ts';
import { readRallarCrdtCatchUpResponse } from '@shared-server/rallar-system/crdt/persistence/read-rallar-crdt-catch-up-response.ts';
import { computeRallarCrdtCatchUpMessage } from '@shared-server/rallar-system/crdt/realtime/compute-rallar-crdt-catch-up-message.ts';
import type {
    RallarCrdtMessageTransport,
    RallarCrdtTransportMessage,
    RallarCrdtTransportSendInput,
    RallarCrdtTransportSendResult
} from '@shared-web/browser/crdt/browser-crdt-transport.ts';
import { BrowserRallarMessageSender } from '@shared-web/browser/messages/browser-rallar-message-sender.ts';
import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { validateALMessageResourceLimits } from '@shared/al-contracts/al-message-resource-limits.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/al-policy.ts';
import {
    AL_VOLATILE_SESSION_LIMITS,
    ALVolatileSessionBudget
} from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import {
    RALLAR_CRDT_APPEND_RESPONSE_TYPE_ID,
    RALLAR_CRDT_CATCH_UP_REQUEST_TYPE_ID,
    RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID,
    RALLAR_CRDT_PROTOCOL_VERSION,
    RALLAR_CRDT_UPDATE_TYPE_ID,
    type RallarCrdtAppendResponseEnvelope,
    type RallarCrdtCatchUpRequestEnvelope,
    type RallarCrdtUpdateEnvelope
} from '@shared/crdt/mod.ts';
import {
    admitWsQueueBoxServerSend,
    createWsQueueBoxServerSenderCapacityState
} from '@shared/services/ws-queue-box-server/capacity/admit-ws-queue-box-server-send.ts';
import { WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';

export const ROOM_REF = { applicationId: 'fjordfall', workspaceId: 'default', groupId: 'cove' };
const LIMITS = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender;
const MESSAGE_TTL_MS = BrowserRallarMessageSender.DEFAULT_MESSAGE_TTL_MS;
export const NETWORK_MS = 20;

interface Listener {
    readonly topicId?: string;
    readonly typeId?: string;
    readonly handler: (message: RallarCrdtTransportMessage<object>) => void | Promise<void>;
}

interface Connection {
    open: boolean;
    /** The message the page is still at work on. */
    handling: Promise<void>;
    /** What the page let out while it was out of reach, by the time each message dies. */
    held: { readonly deadlineAtMs: number; readonly send: () => void; }[];
    readonly listeners: Set<Listener>;
    /** What the page itself lets out and takes in. */
    readonly page: ALVolatileSessionBudget;
    readonly sent: ReturnType<typeof createWsQueueBoxServerSenderCapacityState>;
}

/** How the server treats the updates of the drawing that come in from now on. */
export type Saving = 'saves' | 'loses';

/**
 * The server between the pages of a room, as far as the shared drawing goes through it. What it takes from a page is
 * decided by the platform's own send limits, and what it keeps and answers by the platform's own log and page size;
 * the sockets and the time an update takes to be saved are stand-ins. Everything a page of the game sends counts against
 * its limits.
 */
export class RoomServer {
    /** One update is saved after another. A busy server saves about 14 a second, and its answer is behind by this. */
    saveMs = 70;
    answerMs = 1500;
    /** How long one answer of the drawing's history takes to reach a page and be read. */
    historyMs = 0;
    /** How much later than a direct link the server hands on what goes between the pages. */
    lateMs = 0;
    saving: Saving = 'saves';
    /** The type of every message that did not fit the send limits of its page or of the server. */
    readonly refused: string[] = [];
    /** How many updates of the drawing were saved, a second copy included. */
    saved = 0;
    private readonly log = new InMemoryRallarCrdtLogRepository({ serverId: 'server' });
    private readonly connections = new Map<string, Connection>();
    private lastSave: Promise<void> = Promise.resolve();

    connect(session: string): RallarCrdtMessageTransport {
        const connection: Connection = {
            open: true,
            handling: Promise.resolve(),
            held: [],
            listeners: new Set(),
            page: new ALVolatileSessionBudget(AL_VOLATILE_SESSION_LIMITS),
            sent: createWsQueueBoxServerSenderCapacityState(LIMITS, 3_600_000, Date.now())
        };
        this.connections.set(session, connection);
        return {
            ws: {
                send: (input) => this.receive(session, input),
                onMessage: (selector, handler) => {
                    const listener = { ...selector, handler: handler as Listener['handler'] };
                    connection.listeners.add(listener);
                    return () => connection.listeners.delete(listener);
                }
            }
        };
    }

    drop(session: string) {
        this.connections.get(session)!.open = false;
    }

    restore(session: string) {
        const connection = this.connections.get(session)!;
        connection.open = true;
        for (const { deadlineAtMs, send } of connection.held.splice(0)) {
            if (deadlineAtMs > Date.now()) {
                send();
            }
        }
    }

    /** The platform may hand a page its next messages only once the handler of an earlier one is done. */
    holdUp(session: string, handled: Promise<void> | void) {
        const connection = this.connections.get(session)!;
        connection.handling = Promise.all([connection.handling, handled]).then(() => {});
    }

    /** What the page has under way of its own and of others'. */
    readUsage(session: string) {
        return this.connections.get(session)!.page.readReport(Date.now());
    }

    private async receive<T>(
        session: string,
        input: RallarCrdtTransportSendInput<T>
    ): Promise<RallarCrdtTransportSendResult> {
        return { transport: 'ws', status: this.carry(session, input, () => void this.answer(session, input)) };
    }

    /** Takes a message from a page; `arrived` is called once the server has admitted it. */
    carry<T>(session: string, input: RallarCrdtTransportSendInput<T>, arrived: () => void, refused?: () => void): 'sent' | 'failed' {
        const connection = this.connections.get(session)!;
        const message = toMessage(session, input);
        if (validateALMessageResourceLimits(message).length) {
            return 'failed';
        }
        if (connection.page.tryAdmit(toCounted(message)).left) {
            this.refused.push(input.typeId);
            return 'failed';
        }
        const send = () =>
            after(NETWORK_MS + this.lateMs, () => {
                if (connection.open) {
                    (this.admit(message, connection) ? arrived : refused)?.();
                }
            });
        // The platform lets a message out while the page is away and sends it on its return, unless it died by then.
        if (connection.open) {
            send();
        }
        else {
            connection.held.push({ deadlineAtMs: Date.now() + MESSAGE_TTL_MS, send });
        }
        return 'sent';
    }

    private admit(message: ALMessage, { sent }: Connection) {
        const admission = admitWsQueueBoxServerSend({
            limits: LIMITS,
            message,
            effective: normalizeALQosPolicy(message).effective,
            connectionPeerId: message.id.senderId,
            nowEpochMs: Date.now(),
            durableEffectTtlMs: 1_800_000,
            isExemptSignal: () => false,
            waitsForRoom: false,
            state: sent
        });
        if (admission.left) {
            this.refused.push(message.payload.typeId);
        }
        return !admission.left;
    }

    private async answer<T>(session: string, input: RallarCrdtTransportSendInput<T>) {
        if (input.typeId === RALLAR_CRDT_UPDATE_TYPE_ID) {
            return this.save(session, input as RallarCrdtTransportSendInput<RallarCrdtUpdateEnvelope>);
        }
        if (input.typeId === RALLAR_CRDT_CATCH_UP_REQUEST_TYPE_ID) {
            const request = input.payload as RallarCrdtCatchUpRequestEnvelope;
            const response = await readRallarCrdtCatchUpResponse({ repository: this.log, request, now: Date.now });
            const toAnswer = (payload: typeof response) => ({ ...input, typeId: RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID, payload });
            const page = computeRallarCrdtCatchUpMessage({ response, toMessage: (payload) => toMessage('server', toAnswer(payload)) });
            after(this.historyMs, () => this.deliver(session, toAnswer(JSON.parse(page.payload.resource))));
            return;
        }
        this.relay(session, input);
    }

    private save(session: string, input: RallarCrdtTransportSendInput<RallarCrdtUpdateEnvelope>) {
        if (this.saving !== 'saves') {
            return;
        }
        const update = input.payload;
        this.lastSave = this.lastSave.then(async () => {
            await new Promise<void>((resolve) => after(this.saveMs, resolve));
            this.saved++;
            const result = await this.log.append({
                update,
                trusted: { actorId: session, principalId: session, sessionId: session, authorizationScope: 'room' }
            });
            const payload: RallarCrdtAppendResponseEnvelope = {
                protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
                requestId: update.updateId,
                document: update.document,
                acceptedAtEpochMs: Date.now(),
                results: [result]
            };
            after(this.answerMs, () => {
                this.deliver(session, { ...input, typeId: RALLAR_CRDT_APPEND_RESPONSE_TYPE_ID, payload });
                this.relay(session, input);
            });
        });
    }

    private relay<T>(session: string, input: RallarCrdtTransportSendInput<T>) {
        for (const other of this.connections.keys()) {
            if (other !== session) {
                this.deliver(other, input);
            }
        }
    }

    private deliver<T>(session: string, input: RallarCrdtTransportSendInput<T>) {
        const { topicId, typeId, payload } = input;
        after(NETWORK_MS, async () => {
            const connection = this.connections.get(session)!;
            connection.page.record(toCounted(toMessage('server', input)));
            await connection.handling;
            for (const listener of connection.open ? connection.listeners : []) {
                if ((listener.topicId ?? topicId) === topicId && (listener.typeId ?? typeId) === typeId) {
                    void listener.handler({ topicId, typeId, payload: structuredClone(payload) as object, transport: 'ws' });
                }
            }
        });
    }
}

export function after(ms: number, run: () => void) {
    setTimeout(run, ms);
}

function toCounted(message: ALMessage): ALVolatileSessionBudget.Admission {
    const nowMs = Date.now();
    return { msgId: message.id.msgId, bytes: JSON.stringify(message).length, deadlineAtMs: nowMs + MESSAGE_TTL_MS, nowMs, trackKey: undefined };
}

function toMessage<T>(senderId: string, input: RallarCrdtTransportSendInput<T>): ALMessage {
    const { topicId, typeId, payload, contextId = '', resourceId } = input;
    return newALBroadcastMessage({
        senderId,
        createdAtEpochMs: Date.now(),
        route: newALRoute(topicId, contextId, resourceId ?? crypto.randomUUID()),
        typeId,
        resource: payload,
        scope: 'room',
        options: { groupRef: ROOM_REF, ttlMs: MESSAGE_TTL_MS }
    });
}
