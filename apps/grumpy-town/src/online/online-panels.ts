import type { AuthenticatedResource } from '@shared-web/browser/api/authenticated-resource.ts';
import type { FriendPerson } from '@shared/api/friends/friends-view.ts';
import type { MatchmakingSnapshot } from '@shared/api/matchmaking/matchmaking-snapshot.ts';

import type { OnlineSession } from './online-session.ts';

export function renderMatchmaking(root: HTMLElement, resource: AuthenticatedResource.State<MatchmakingSnapshot>): void {
    const state = resource.view?.state;
    const disabled = resource.busy || resource.retryPending ? 'disabled' : '';
    let detail = '<p>Loading matchmaking…</p>';
    if (state?.status === 'idle' || state?.status === 'ended') {
        detail = `<p>${
            state.status === 'ended' ? toLobbyHtml(state.reason.replaceAll('-', ' ')) : 'Find another mischief maker.'
        }</p><button data-action="find" class="primary" ${disabled}>Find players</button>`;
    }
    if (state?.status === 'searching') {
        detail =
            `<p role="status">Looking for players…</p><button data-action="cancel-search" ${disabled}>Cancel search</button>`;
    }
    if (state?.status === 'confirming') {
        const confirmed = state.players.find((player) => player.principalId === resource.view?.principalId)?.confirmed;
        detail = `<p role="status">Players found! ${
            state.players.filter((player) => player.confirmed).length
        }/${state.players.length} confirmed.</p><button data-action="confirm" ${disabled} ${
            confirmed ? 'disabled' : ''
        }>${
            confirmed
                ? 'Waiting for friends'
                : 'Confirm match'
        }</button><button data-action="cancel-search" ${disabled}>Decline match</button>`;
    }
    if (state?.status === 'matched') {
        detail =
            `<p role="status">Your group is ready.</p><button data-action="enter-match" class="primary" ${disabled}>Enter matched town</button>`;
    }
    root.innerHTML = `<h2>Find players</h2>${detail}<p role="alert">${toLobbyHtml(resource.error ?? '')}</p>${
        resource.retryPending
            ? `<button data-action="retry-matchmaking-action" ${
                resource.busy ? 'disabled' : ''
            }>Retry matchmaking action</button>`
            : ''
    }<button data-action="retry-search" ${disabled}>Refresh matchmaking</button>`;
}

export function renderFriends(root: HTMLElement, state: Pick<OnlineSession.State, 'friends' | 'rooms'>): void {
    if (!root.childElementCount) {
        root.innerHTML =
            `<h2>Friends</h2><form id="add-friend"><label>Friend username<input name="friend" required maxlength="64"></label><button>Send friend request</button></form><div id="friend-results"></div>`;
    }
    const results = root.querySelector('#friend-results');
    if (!results) {
        return;
    }
    const { view, busy, error, retryPending } = state.friends;
    const invitations = view?.invitations.map((invite) => {
        const sender = view.contacts.find((person) => person.principalId === invite.senderPrincipalId);
        return `<li>${
            toLobbyHtml(sender?.displayName || 'A friend')
        } invited you.<button data-action="open-invitation" data-invitation="${
            toLobbyHtml(invite.invitationId)
        }">Open invitation</button><button data-action="dismiss" data-invitation="${
            toLobbyHtml(invite.invitationId)
        }">Dismiss</button></li>`;
    }).join('') ?? '';
    results.innerHTML = `<p role="alert">${toLobbyHtml(error ?? '')}</p>${
        toFriendListHtml(state)
    }<ul>${invitations}</ul><button data-action="visibility">${
        view?.shareOnline ? 'Hide online status' : 'Share online status with friends'
    }</button><button data-action="refresh-social">Refresh friends</button>${
        retryPending
            ? '<button data-action="retry-friend-action">Retry friend action</button>'
            : ''
    }`;
    for (const button of root.querySelectorAll('button')) {
        button.disabled = busy || (retryPending && button.dataset.action !== 'retry-friend-action');
    }
}

function toFriendListHtml({ friends: { view, error }, rooms }: Pick<OnlineSession.State, 'friends' | 'rooms'>): string {
    if (!view) {
        return error ? '' : '<p role="status">Loading friends…</p>';
    }
    const people = view.contacts.map((person) => toFriendHtml(person, Boolean(rooms.currentRoomRef))).join('');
    return `<ul>${people || '<li>No friends yet.</li>'}</ul>`;
}

function toFriendHtml(person: FriendPerson, hasRoom: boolean): string {
    const principal = toLobbyHtml(person.principalId);
    let actions: [action: string, label: string][];
    switch (person.status) {
        case 'incoming':
            actions = [['accept', 'Accept'], ['decline', 'Decline']];
            break;
        case 'outgoing':
            actions = [['cancel-friend', 'Cancel request']];
            break;
        case 'blocked':
            actions = [['unblock', 'Unblock']];
            break;
        case 'friend':
            actions = hasRoom ? [['invite', 'Invite to town'], ['remove', 'Remove']] : [['remove', 'Remove']];
    }
    if (person.status !== 'blocked') {
        actions.push(['block', 'Block']);
    }
    return `<li class="friend"><strong>${
        toLobbyHtml(person.displayName || person.username)
    }</strong><span>${person.status} · ${person.presence}</span><div class="button-row">${
        actions.map(([action, label]) =>
            `<button data-action="${action}" data-principal="${principal}">${label}</button>`
        ).join('')
    }</div></li>`;
}

function toLobbyHtml(text: string): string {
    return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
        .replaceAll('\'', '&#39;');
}
