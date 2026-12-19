import type { ALInboundMessageReference } from '@shared/alm/inbound/al-inbound-canonical-message.ts';
import type { ALSessionAppHandOvers } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { AtMostOnceRuns } from '@shared/resilience/at-most-once-runs.ts';

/**
 * How many messages a tab remembers handing its app. Past it the one handed first is forgotten: a copy of it handed
 * again runs the app's handlers again, and a copy of it that ends unhandled is told expired, not unfinished.
 */
export const BROWSER_MESSAGE_HAND_OVERS_MAX_MESSAGES = 4_096;

/**
 * The messages this tab handed its app, keyed by sender and id, across its carriers, lanes and connects: the app's
 * handlers run each to a done outcome at most once. The session's inbound lanes read it as their record of what was
 * handed (`ALSessionAppHandOvers`).
 */
export class BrowserMessageHandOvers implements ALSessionAppHandOvers {
    private readonly runs = new AtMostOnceRuns<string>({ maxKeys: BROWSER_MESSAGE_HAND_OVERS_MAX_MESSAGES });

    begin(message: ALInboundMessageReference): AtMostOnceRuns.Turn {
        return this.runs.begin(toHandOverKey(message));
    }

    finish(message: ALInboundMessageReference, outcome: AtMostOnceRuns.Outcome): void {
        this.runs.finish(toHandOverKey(message), outcome);
    }

    isHanded(message: ALInboundMessageReference): boolean {
        return this.runs.isBegun(toHandOverKey(message));
    }
}

function toHandOverKey(message: ALInboundMessageReference): string {
    return `${message.senderId}\u0000${message.msgId}`;
}
