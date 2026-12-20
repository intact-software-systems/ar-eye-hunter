import type { ALInboundMessageReference } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import type { ALSessionAppHandOvers } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { AtMostOnceRuns } from '@shared/cache/at-most-once-runs.ts';

/**
 * How many messages a tab remembers notifying its listeners of. Past it the one notified first is forgotten: a copy of
 * it handed again notifies the listeners again, and a copy of it that ends unhandled is told expired, not unfinished.
 */
export const BROWSER_MESSAGE_HAND_OVERS_MAX_MESSAGES = 4_096;

/**
 * The messages this tab handed its consumers, across its carriers, lanes and connects, keyed by the authenticated
 * session, sender and id: a later login in the tab reads nothing an earlier one handed. Each connect's inbound lanes
 * note a copy they handed whose delivery went unrecorded and read the record through `toSessionHandOvers`; the
 * `rallar.messages` gate notifies its listeners of each message once through `notifyOnce`.
 */
export class BrowserMessageHandOvers {
    private readonly runs = new AtMostOnceRuns<string>({ maxKeys: BROWSER_MESSAGE_HAND_OVERS_MAX_MESSAGES });

    /**
     * Notifies the listeners of the message once: a hand-over while they still handle it waits for them and runs
     * nothing, and so does a hand-over after.
     */
    async notifyOnce(
        sessionId: string,
        message: ALInboundMessageReference,
        notify: () => Promise<void>
    ): Promise<void> {
        await this.runs.run(toHandOverKey(sessionId, message), notify);
    }

    /** The record as one session's lanes read and note it. */
    toSessionHandOvers(sessionId: string): ALSessionAppHandOvers {
        return {
            noteHanded: (message) => this.runs.note(toHandOverKey(sessionId, message)),
            isHanded: (message) => this.runs.isKnown(toHandOverKey(sessionId, message))
        };
    }
}

function toHandOverKey(sessionId: string, message: ALInboundMessageReference): string {
    return `${sessionId}\u0000${message.senderId}\u0000${message.msgId}`;
}
