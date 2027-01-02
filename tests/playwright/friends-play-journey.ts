import { expect, type APIResponse, type Locator, type Page } from '@playwright/test';
import { decodeFriendsView } from '../../packages/shared/api/friends/friends-view.ts';
import { assertIdleViewReads } from './assert-idle-view-reads.ts';
import { openArenaOperations, playTogetherInRoom, toGroupId } from './room-player-journey.ts';
import { scheduleThroughControls } from './scheduled-session-journey.ts';
import { signInIdleSocialPlayers } from './sign-in-idle-social-players.ts';

/** Two independent accounts, visible controls, real API and actual shared gameplay. */
export async function friendsPlayJourney(host: Page, guest: Page, game: 'arena' | 'relic'): Promise<void> {
    await signInIdleSocialPlayers(host, guest, game);
    await openFriends(host);
    await openFriends(guest);
    await expect(friendsPanel(host)).toContainText('No friends or pending requests');
    await expect(friendsPanel(guest)).toContainText('No friends or pending requests');
    await assertIdleViewReads(host, 'social');
    await recoverTerminalFriendsFailure(host);
    await retryUnansweredFriendsRequest(host);
    await exerciseFriendConsent(host, guest);
    await recoverFriendPresence(host, guest, game);
    await removeAndRestoreFriendship(host, guest);
    await inviteScheduledSession(host, guest);
    await inviteToRoomAndPlay(host, guest, game);
    await revokePendingInvitation(host, guest, game);
}

async function recoverTerminalFriendsFailure(page: Page): Promise<void> {
    const panel = friendsPanel(page);
    const endpoint = '**/api/friends/requests/*';
    await page.route(endpoint, async (route) =>
        route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({
                type: 'api-mutation-failure',
                version: 'canonical.v2',
                code: 'app-inbox-retry-exhausted',
                status: 503,
                message: 'The request exhausted its retry budget.',
                issues: null,
                denial: null,
                retry: {
                    kind: 'exhausted',
                    retryAfterMs: null,
                    attempts: 20,
                    lane: null,
                    queueAgeMs: null,
                    dueAgeMs: null
                }
            })
        }));
    await panel.getByRole('checkbox', { name: 'Share when I am online with friends', exact: true }).click();
    await expect(panel.getByRole('alert')).toContainText('Refresh and try the action again.');
    await expect(panel.getByRole('button', { name: 'Retry friends request', exact: true })).toHaveCount(0);
    await page.unroute(endpoint);
    await panel.getByRole('checkbox').click();
    await expect(panel.getByRole('checkbox')).toBeChecked();
    await panel.getByRole('checkbox').click();
    await expect(panel.getByRole('checkbox')).not.toBeChecked();
}

async function retryUnansweredFriendsRequest(page: Page): Promise<void> {
    const panel = friendsPanel(page);
    const endpoint = '**/api/friends/requests/*';
    await page.route(endpoint, (route) => route.abort('connectionrefused'));
    await panel.getByRole('checkbox', { name: 'Share when I am online with friends', exact: true }).click();
    await expect(panel.getByRole('alert')).toContainText(
        'No answer from the server. Check your connection and try again.'
    );
    await page.unroute(endpoint);
    await panel.getByRole('button', { name: 'Retry friends request', exact: true }).click();
    await expect(panel.getByRole('checkbox')).toBeChecked();
    await expect(panel.getByRole('alert')).toHaveCount(0);
    await panel.getByRole('checkbox').click();
    await expect(panel.getByRole('checkbox')).not.toBeChecked();
}

async function exerciseFriendConsent(host: Page, guest: Page): Promise<void> {
    const hostPanel = friendsPanel(host);
    const guestPanel = friendsPanel(guest);
    await hostPanel.getByLabel('Friend username', { exact: true }).fill('bob');
    await hostPanel.getByRole('button', { name: 'Send friend request', exact: true }).click();
    await expect(hostPanel).toContainText('Friend request sent');
    await guestPanel.getByRole('button', { name: 'Decline request', exact: true }).click();
    await expect(guestPanel).toContainText('No friends or pending requests');
    await expect(hostPanel).toContainText('No friends or pending requests');
    await hostPanel.getByRole('button', { name: 'Send friend request', exact: true }).click();
    await hostPanel.getByRole('button', { name: 'Cancel request', exact: true }).click();
    await expect(hostPanel).toContainText('No friends or pending requests');
    await hostPanel.getByRole('button', { name: 'Send friend request', exact: true }).click();
    await guestPanel.getByRole('button', { name: 'Accept request', exact: true }).click();
    await expect(guestPanel.getByRole('button', { name: 'Remove friend', exact: true })).toBeEnabled();
    await expect(hostPanel).toContainText('Online status private');
    await guestPanel.getByRole('checkbox', { name: 'Share when I am online with friends', exact: true }).click();
    await expect(guestPanel.getByRole('checkbox')).toBeChecked();
    await expect(hostPanel).toContainText('Online in this game');
}

async function recoverFriendPresence(host: Page, guest: Page, game: 'arena' | 'relic'): Promise<void> {
    const returnUrl = guest.url();
    await guest.goto('about:blank');
    await expect(friendsPanel(host)).toContainText('Away from this game', { timeout: 70000 });
    await guest.goto(returnUrl);
    if (game === 'arena') {
        await openArenaOperations(guest);
    }
    await openFriends(guest);
    await expect(friendsPanel(host)).toContainText('Online in this game');
    await expect(friendsPanel(guest).getByRole('article', { name: 'Friend alice', exact: true })).toBeVisible();
    await assertIdleViewReads(host, 'social');
}

async function removeAndRestoreFriendship(host: Page, guest: Page): Promise<void> {
    const hostPanel = friendsPanel(host);
    const guestPanel = friendsPanel(guest);
    await guestPanel.getByRole('checkbox', { name: 'Share when I am online with friends', exact: true }).click();
    await expect(guestPanel.getByRole('checkbox')).not.toBeChecked();
    await expect(hostPanel).toContainText('Online status private');
    await hostPanel.getByRole('button', { name: 'Remove friend', exact: true }).click();
    await expect(hostPanel).toContainText('No friends or pending requests');
    await expect(guestPanel).toContainText('No friends or pending requests');
    await hostPanel.getByRole('button', { name: 'Send friend request', exact: true }).click();
    await expect(hostPanel).toContainText('Friend request sent');
    await guestPanel.getByRole('button', { name: 'Accept request', exact: true }).click();
    await expect(guestPanel.getByRole('button', { name: 'Remove friend', exact: true })).toBeEnabled();
    await expect(hostPanel.getByRole('button', { name: 'Remove friend', exact: true })).toBeEnabled();
}

async function inviteScheduledSession(host: Page, guest: Page): Promise<void> {
    const session = await scheduleThroughControls(host, 20 * 60_000);
    const hostFriends = friendsPanel(host);
    const guestFriends = friendsPanel(guest);
    await hostFriends.getByRole('combobox', { name: 'Invitation destination', exact: true }).selectOption(
        `session:${session.groupId}`
    );
    await hostFriends.getByRole('button', { name: 'Invite to destination', exact: true }).click();
    await expect(hostFriends.getByRole('button', { name: 'Refresh friends', exact: true })).toBeEnabled();
    await guestFriends.getByRole('button', { name: 'View invited session', exact: true }).click();
    const guestSession = guest.getByRole('region', { name: 'Scheduled sessions', exact: true });
    await expect(guestSession.getByRole('article', { name: 'Session details', exact: true })).toBeVisible();
    await guestSession.getByRole('button', { name: 'Reserve a seat', exact: true }).click();
    await expect(guestSession).toContainText('Your seat is reserved');
    await expect(guestSession.getByRole('button', { name: 'Enter lobby', exact: true })).toBeDisabled();
    const hostSession = host.getByRole('region', { name: 'Scheduled sessions', exact: true });
    await hostSession.getByText('Change schedule', { exact: true }).click();
    await hostSession.getByRole('button', { name: 'Cancel session', exact: true }).click();
    await expect(guestSession).toContainText('This session was cancelled.', { timeout: 30_000 });
    await guestFriends.getByRole('button', { name: 'Dismiss invitation', exact: true }).click();
    await expect(guestFriends.getByRole('button', { name: 'View invited session', exact: true })).toHaveCount(0);
}

async function inviteToRoomAndPlay(host: Page, guest: Page, game: 'arena' | 'relic'): Promise<void> {
    await host.getByRole('button', { name: game === 'arena' ? 'New unlisted arena' : 'New unlisted room', exact: true })
        .click();
    const link = host.getByLabel('Room link', { exact: true });
    await expect(link).toHaveValue(/#rallar-room\?/);
    const roomId = toGroupId(await link.inputValue());
    await openFriends(host);
    await friendsPanel(host).getByRole('combobox', { name: 'Invitation destination', exact: true }).selectOption(
        'current'
    );
    await friendsPanel(host).getByRole('button', { name: 'Invite to destination', exact: true }).click();
    await expect(friendsPanel(host).getByRole('button', { name: 'Refresh friends', exact: true })).toBeEnabled();
    await friendsPanel(guest).getByRole('button', { name: 'Join invited room', exact: true }).click();
    await expect(guest.getByText(`Entered ${roomId}.`, { exact: true })).toBeVisible({ timeout: 30000 });
    await guest.reload();
    if (game === 'arena') {
        await openArenaOperations(guest);
    }
    await openFriends(guest);
    await expect(friendsPanel(guest).getByRole('article', { name: 'Friend alice', exact: true })).toBeVisible();
    await expect(guest.getByText(`Entered ${roomId}.`, { exact: true })).toBeVisible({ timeout: 30000 });
    await playTogetherInRoom(host, guest, game);
}

async function revokePendingInvitation(host: Page, guest: Page, game: 'arena' | 'relic'): Promise<void> {
    if (game === 'arena') {
        await openArenaOperations(host);
        await openArenaOperations(guest);
    }
    const hostPanel = friendsPanel(host);
    const guestPanel = friendsPanel(guest);
    await hostPanel.getByRole('button', { name: 'Invite to destination', exact: true }).click();
    await expect(hostPanel.getByRole('button', { name: 'Refresh friends', exact: true })).toBeEnabled();
    await expect(guestPanel.getByRole('button', { name: 'Join invited room', exact: true })).toBeEnabled();
    const endpoint = '**/api/friends/apps/*/workspaces/*';
    let beforeBlock: APIResponse | undefined;
    let invitationWithdrawn = false;
    // Every refresh shows the list from before the block, so the stale control stays until the click. A held refresh
    // would remove it: the page clears the list when a read passes its time limit.
    await guest.route(endpoint, async (route) => {
        const current = await route.fetch();
        beforeBlock ??= current;
        await route.fulfill({ response: beforeBlock });
        invitationWithdrawn = decodeFriendsView(await current.json()).invitations.length === 0;
    });
    await guestPanel.getByRole('button', { name: 'Refresh friends', exact: true }).click();
    await expect.poll(() => beforeBlock !== undefined).toBe(true);
    await hostPanel.getByRole('button', { name: 'Block', exact: true }).click();
    await expect(hostPanel).toContainText('Blocked. Unblocking will not restore friendship.');
    await expect.poll(() => invitationWithdrawn).toBe(true);
    await guest.unroute(endpoint);
    await guestPanel.getByRole('button', { name: 'Join invited room', exact: true }).click();
    await expect(guestPanel.getByRole('alert')).toContainText('no longer available');
    await expect(guestPanel.getByRole('article', { name: 'Friend alice', exact: true })).toHaveCount(0);
    await hostPanel.getByRole('button', { name: 'Unblock', exact: true }).click();
    await expect(hostPanel).toContainText('No friends or pending requests');
}

function friendsPanel(page: Page): Locator {
    return page.getByRole('region', { name: 'Friends and invitations', exact: true });
}

async function openFriends(page: Page): Promise<void> {
    const panel = friendsPanel(page);
    await expect(panel).toBeVisible();
    const details = panel.locator('details');
    if (await details.getAttribute('open') === null) {
        await panel.locator('summary').click();
    }
    await expect(panel.getByRole('button', { name: 'Refresh friends', exact: true })).toBeEnabled();
}
