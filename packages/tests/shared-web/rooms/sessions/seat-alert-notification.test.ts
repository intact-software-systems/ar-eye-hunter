import { expect, it } from 'vitest';
import { seatAlertNotification } from '@shared-web/browser/rooms/sessions/seat-alert-notification.ts';

it('opens a canonical booking preview from the registered application, without letting a notification claim a seat or override its destination', () => {
    const message = { type: 'rallar-seat-ready', room: { applicationId: 'game', workspaceId: 'club', groupId: 'saturday' },
        offerRevision: 3, tag: 'a'.repeat(32) };
    const notice = seatAlertNotification('https://club.example/games/arena/', message);
    const launch = new URL(notice.url);
    expect(launch.origin + launch.pathname).toBe('https://club.example/games/arena/');
    expect(launch.hash).toContain('#rallar-session?');
    expect(new URLSearchParams(launch.hash.split('?')[1]).get('groupId')).toBe('saturday');
    expect(notice.options.tag).toBe(message.tag);
    expect(() => seatAlertNotification('https://club.example/', { ...message, url: 'https://other.example/' })).toThrow();
});

it('distinguishes an expired notification from a newer offer for the same session and ignores another date', async () => {
    const { openedSeatOffer } = await import('@shared-web/browser/rooms/sessions/seat-alert-notification.ts');
    const room = { applicationId: 'club', workspaceId: 'north', groupId: 'sat' };
    const notice = seatAlertNotification('https://club.example/', { type: 'rallar-seat-ready', room, offerRevision: 4, tag: 'b'.repeat(32) });
    expect(openedSeatOffer(new URL(notice.url), room)).toBe(4);
    expect(openedSeatOffer(new URL(notice.url), { ...room, groupId: 'sun' })).toBeNull();
});

it('opens a standby invitation without presenting a stale offer or treating the alert as consent to join', async () => {
    const { openedSeatOffer } = await import('@shared-web/browser/rooms/sessions/seat-alert-notification.ts');
    const room = { applicationId: 'club', workspaceId: 'north', groupId: 'sat' };
    const notice = seatAlertNotification('https://club.example/', { type: 'rallar-standby-open', room, tag: 'a'.repeat(32) });
    expect(notice.title).toBe('Standby is open');
    expect(new URL(notice.url).hash).toContain('#rallar-session?');
    expect(openedSeatOffer(new URL(notice.url), room)).toBeNull();
});
