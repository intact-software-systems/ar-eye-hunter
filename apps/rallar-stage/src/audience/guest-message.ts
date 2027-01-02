import type { RallarRoomMessageChannelDefinition } from '@shared-web/browser/rallar.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { QUESTION_MAX_LENGTH, type Scene } from '../show/scene.ts';

const MESSAGE_ID_LENGTH = crypto.randomUUID().length;

interface GuestMessageIdentity {
    /** Random, so the host can tell everyone which messages it has and nobody learns whose they are. */
    readonly id: string;
    /** Grows with everything one phone sends, so that an older message that comes late changes nothing. */
    readonly order: number;
}

export interface Vote extends GuestMessageIdentity {
    readonly kind: 'vote';
    readonly pollId: number;
    /** The position of the chosen answer. */
    readonly choice: number;
}

export interface Question extends GuestMessageIdentity {
    readonly kind: 'question';
    readonly text: string;
}

/** What a guest tells the host alone. It names no sender: the host goes by the one that the platform names. */
export type GuestMessage = Vote | Question;

/** Every member of a room may send on it. Guests send over the server to the host's pages, never to other phones. */
export function toGuestMessageChannel(roomRef: GroupRef): RallarRoomMessageChannelDefinition {
    return { topicId: 'room.stage.to-host', typeId: 'stage.to-host', purpose: 'command', access: 'members', roomRef };
}

export function decodeGuestMessage(payload: ApiJsonValue): GuestMessage | undefined {
    return decodeVote(payload) ?? decodeQuestion(payload);
}

function decodeVote(payload: ApiJsonValue): Vote | undefined {
    if (!isApiJsonObject(payload) || !hasExactKeys(payload, ['kind', 'id', 'order', 'pollId', 'choice'])) {
        return undefined;
    }
    const { kind, id, order, pollId, choice } = payload;
    return kind === 'vote' && isMessageId(id) && isCount(order) && isCount(pollId) && isCount(choice)
        ? { kind, id, order, pollId, choice }
        : undefined;
}

function decodeQuestion(payload: ApiJsonValue): Question | undefined {
    if (!isApiJsonObject(payload) || !hasExactKeys(payload, ['kind', 'id', 'order', 'text'])) {
        return undefined;
    }
    const { kind, id, order, text } = payload;
    return kind === 'question' && isMessageId(id) && isCount(order) &&
            typeof text === 'string' && text.trim().length > 0 && text.length <= QUESTION_MAX_LENGTH
        ? { kind, id, order, text }
        : undefined;
}

/**
 * What the scene says about a guest's own message: the host's page `has` it, is `done` with it, is still `missing` it,
 * or has closed the vote without it, `late`; undefined while the scene does not take it. The host saves a message
 * before it says so.
 */
export function resolveReceipt(message: GuestMessage, scene: Scene): 'missing' | 'late' | 'has' | 'done' | undefined {
    if (message.kind === 'vote' && (scene.kind === 'poll' || scene.kind === 'result')) {
        if (scene.pollId !== message.pollId) {
            return undefined;
        }
        if (scene.receivedIds.includes(message.id)) {
            return 'has';
        }
        return scene.kind === 'poll' ? 'missing' : 'late';
    }
    if (message.kind === 'question' && scene.kind === 'questions') {
        if (scene.doneIds.includes(message.id)) {
            return 'done';
        }
        return scene.waitingIds.includes(message.id) ? 'has' : 'missing';
    }
    return undefined;
}

function isMessageId(value: ApiJsonValue): value is string {
    return typeof value === 'string' && value.length === MESSAGE_ID_LENGTH;
}

function isCount(value: ApiJsonValue): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
