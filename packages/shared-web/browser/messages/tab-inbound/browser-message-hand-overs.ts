import type { ALInboundMessageReference } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import type { ALSessionAppHandOvers } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { AtMostOnceRuns } from '@shared/cache/at-most-once-runs.ts';

/**
 * How many messages a tab remembers handing its app. Past it the one handed first is forgotten: a copy of it handed
 * again runs the app's listeners again, and a copy of it that ends unhandled is told expired, not unfinished.
 */
export const BROWSER_MESSAGE_HAND_OVERS_MAX_MESSAGES = 4_096;

export namespace BrowserMessageHandOvers {
    /** One hand-over to the app's listeners, under the session it began in; its runner finishes it. */
    export interface HandOver {
        readonly key: string;
        readonly turn: AtMostOnceRuns.Turn;
    }
}

/**
 * The messages this tab handed its consumers, across its carriers, lanes and connects, keyed by the authenticated
 * session, sender and id: a later login in the tab reads nothing an earlier one handed. Each connect's inbound lanes
 * note every copy they hand on and read the record through `toSessionHandOvers`; the `rallar.messages` listeners run
 * each message to a done outcome at most once through `begin` and `finish`.
 */
export class BrowserMessageHandOvers {
    private readonly runs = new AtMostOnceRuns<string>({ maxKeys: BROWSER_MESSAGE_HAND_OVERS_MAX_MESSAGES });

    begin(sessionId: string, message: ALInboundMessageReference): BrowserMessageHandOvers.HandOver {
        const key = toHandOverKey(sessionId, message);
        return { key, turn: this.runs.begin(key) };
    }

    finish(handOver: BrowserMessageHandOvers.HandOver, outcome: AtMostOnceRuns.Outcome): void {
        this.runs.finish(handOver.key, outcome);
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
