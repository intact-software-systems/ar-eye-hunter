import { hasApiErrorStatus } from '@shared-web/browser/api/http-error.ts';

import type { TownConnection } from './town-connection.ts';

/**
 * Tells the player about a lost connection, over the lobby, a round and its results alike. The text's element is always
 * there, because a screen reader reads out a change of it, not its first appearance.
 */
export class TownConnectionNotice {
    private readonly notice = document.createElement('div');
    private readonly text = document.createElement('p');
    private readonly button = document.createElement('button');

    constructor(root: HTMLElement, reconnect: () => void) {
        this.notice.id = 'town-connection';
        this.text.setAttribute('role', 'status');
        this.button.type = 'button';
        this.button.textContent = 'Reconnect';
        this.button.addEventListener('click', reconnect);
        this.notice.append(this.text, this.button);
        root.append(this.notice);
        this.show({ kind: 'steady' });
    }

    show(state: TownConnection.State): void {
        const text = toNoticeText(state);
        this.notice.dataset.kind = state.kind;
        this.button.hidden = !hasPress(state);
        if (this.text.textContent !== text) {
            this.text.textContent = text;
        }
    }
}

/** Whether pressing changes anything; a town that no longer exists stays gone. */
function hasPress(state: TownConnection.State): boolean {
    return state.kind === 'lost'
        ? !hasApiErrorStatus(state.error, 404)
        : state.kind !== 'steady' && state.kind !== 'reconnecting';
}

function toNoticeText(state: TownConnection.State): string {
    switch (state.kind) {
        case 'steady':
            return '';
        case 'entering':
            return 'Still connecting to your town…';
        case 'reconnecting':
        case 'returning':
            return 'Connection lost. Reconnecting…';
        case 'replaced':
            return 'Your town is open in another tab. Reconnecting here disconnects that tab.';
        case 'lost':
            return toLostText(state.error);
    }
}

/** The server names no cause, so neither does this. */
function toLostText(error: Error): string {
    if (hasApiErrorStatus(error, 404)) {
        return 'This town no longer exists.';
    }
    return hasApiErrorStatus(error, 403)
        ? 'You are no longer in this town.'
        : 'Grumpy Town could not be reached.';
}
