import { hasApiErrorStatus } from '@shared-web/browser/api/http-error.ts';

import type { TownConnection } from './town-connection.ts';

/** Tells the player about a lost connection, over the lobby, a round and its results alike. */
export class TownConnectionNotice {
    private readonly notice = document.createElement('div');
    private readonly text = document.createElement('p');
    private readonly button = document.createElement('button');

    constructor(root: HTMLElement, reconnect: () => void) {
        this.notice.id = 'town-connection';
        this.notice.hidden = true;
        this.text.setAttribute('role', 'status');
        this.button.type = 'button';
        this.button.textContent = 'Reconnect';
        this.button.addEventListener('click', reconnect);
        this.notice.append(this.text, this.button);
        root.append(this.notice);
    }

    show(state: TownConnection.State): void {
        this.notice.hidden = state.kind === 'steady';
        this.text.textContent = toNoticeText(state);
    }
}

function toNoticeText(state: TownConnection.State): string {
    switch (state.kind) {
        case 'steady':
            return '';
        case 'returning':
            return 'Connection lost. Returning to your town…';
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
        : 'Connection lost. Your town could not be reached.';
}
