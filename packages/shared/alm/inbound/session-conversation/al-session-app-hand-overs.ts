import type { ALInboundMessageReference } from '../al-inbound-canonical-message.ts';

/**
 * The messages this tab handed its consumers in this session, whatever came of each: the tab's record of at-most-once
 * processing, kept by the layer that calls the app's handlers (shared-web's `BrowserMessageHandOvers`) and read here
 * through this port. No row says a copy was handed, so only this record can tell a copy unfinished rather than expired
 * or lost once no claim may hand it on. It spans the tab's carriers, lanes and connects; another tab, a reload, another
 * login, and a message it no longer holds read as not handed.
 */
export interface ALSessionAppHandOvers {
    /** A lane handed `message` on, to whichever consumer, and no delivery of it was recorded. */
    noteHanded(message: ALInboundMessageReference): void;
    isHanded(message: ALInboundMessageReference): boolean;
}

/** Where no app is handed anything through such a record, as at the WS server, whose lanes never ask. */
export const AL_SESSION_NO_APP_HAND_OVERS: ALSessionAppHandOvers = {
    noteHanded: () => undefined,
    isHanded: () => false
};
