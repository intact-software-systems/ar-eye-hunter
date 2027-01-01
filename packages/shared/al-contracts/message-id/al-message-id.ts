const UUID_LENGTH = 36;
const UUID_PATTERN = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const SENDER_NAMING_MESSAGE_ID = new RegExp(`^${UUID_PATTERN}\\.`);
const PAGE_MADE_MESSAGE_ID = new RegExp(`^${UUID_PATTERN}(?:\\.|$)`);

/** A new message's id: a random part, then the sender it belongs to. */
export function newALMessageId(senderId: string): string {
    return `${crypto.randomUUID()}.${senderId}`;
}

/** The random part of an id `newALMessageId` made. */
export function toALMessageIdRandomPart(msgId: string): string {
    return msgId.slice(0, UUID_LENGTH);
}

/** Whether the id names another sender than `senderId`. An id of any other form names none. */
export function isALMessageIdOfAnotherSender(msgId: string, senderId: string): boolean {
    return SENDER_NAMING_MESSAGE_ID.test(msgId) && msgId.slice(UUID_LENGTH + 1) !== senderId;
}

/** Whether the id names `senderId` as its sender. */
export function isALMessageIdOfSender(msgId: string, senderId: string): boolean {
    return SENDER_NAMING_MESSAGE_ID.test(msgId) && msgId.slice(UUID_LENGTH + 1) === senderId;
}

/** Whether a page made the id: `newALMessageId`'s form, or the random part alone, which pages made before it. */
export function isPageMadeALMessageId(msgId: string): boolean {
    return PAGE_MADE_MESSAGE_ID.test(msgId);
}

/** The id with `senderId` in place of the sender it names; an id that names none stays. For a tool that renames a sender. */
export function toALMessageIdOfSender(msgId: string, senderId: string): string {
    return SENDER_NAMING_MESSAGE_ID.test(msgId) ? `${msgId.slice(0, UUID_LENGTH)}.${senderId}` : msgId;
}
