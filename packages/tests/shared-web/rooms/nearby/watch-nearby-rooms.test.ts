import { expect, it } from 'vitest';

import { watchNearbyRooms } from '@shared-web/browser/rooms/nearby/watch-nearby-rooms.ts';
import type { RallarAuthChangeListener } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { NearbyRoom, NearbyRoomObservation } from '@shared/api/nearby/nearby-room.ts';

import { createManualTimers } from '../../../shared/resilience/manual-timers.ts';

const scope = { applicationId: 'game', workspaceId: 'lobby' };
const room = { label: 'Friday', handle: '1'.repeat(64), available: true, expiresAtEpochMs: 12_000 };

class SearchPage {
    readonly timers = createManualTimers(0);
    readonly authListeners = new Set<RallarAuthChangeListener>();
    readonly activityListeners = new Set<() => void>();
    readonly scope = scope;
    readonly auth = {
        onChange: (listener: RallarAuthChangeListener) => {
            this.authListeners.add(listener);
            return () => this.authListeners.delete(listener);
        }
    };
    readonly activity = {
        isActive: () => this.active,
        onChange: (listener: () => void) => {
            this.activityListeners.add(listener);
            return () => this.activityListeners.delete(listener);
        }
    };
    active = true;
    rooms: readonly NearbyRoom[] = [];
    error: Error | undefined;
    onClear: (() => void) | undefined;
    read = async (): Promise<NearbyRoomObservation> => ({ observedAtEpochMs: this.timers.nowMs(), rooms: [room] });

    readonly onChange = (rooms: readonly NearbyRoom[], error: Error | undefined): void => {
        this.rooms = rooms;
        this.error = error;
        if (!rooms.length) {
            this.onClear?.();
        }
    };

    setActive(active: boolean): void {
        this.active = active;
        for (const changed of this.activityListeners) {
            changed();
        }
    }

    logout(): void {
        for (const changed of this.authListeners) {
            void changed({ reason: 'logout', authenticated: false });
        }
    }
}

it.each([120_000, -30_000])('shows the lease for its remaining lifetime with %i ms device clock skew', async (skew) => {
    const page = new SearchPage();
    const serverTime = 50_000;
    await page.timers.advanceTo(serverTime + skew);
    const live = { ...room, expiresAtEpochMs: serverTime + 2_500 };
    page.read = async () => ({ observedAtEpochMs: serverTime, rooms: [live] });
    const stop = watchNearbyRooms(page, page);
    await page.timers.advance(0);
    expect(page.rooms).toEqual([live]);
    await page.timers.advance(2_499);
    expect(page.rooms).toEqual([live]);
    await page.timers.advance(1);
    expect(page.rooms).toEqual([]);
    stop();
});

it('deducts time in flight from the server lifetime before publishing and scheduling expiry', async () => {
    const page = new SearchPage();
    const pending = Promise.withResolvers<NearbyRoomObservation>();
    page.read = () => pending.promise;
    const stop = watchNearbyRooms(page, page);
    await page.timers.advance(700);
    const expired = { ...room, handle: 'e'.repeat(64), expiresAtEpochMs: 11_500 };
    pending.resolve({ observedAtEpochMs: 11_000, rooms: [expired, room] });
    await page.timers.advance(0);
    expect(page.rooms).toEqual([room]);
    await page.timers.advance(300);
    expect(page.rooms).toEqual([]);
    stop();
});

it('drops expired handles independently between polls and clears stale results on failure before refreshing', async () => {
    const page = new SearchPage();
    const older = { ...room, handle: '2'.repeat(64), expiresAtEpochMs: 2_000 };
    const error = new Error('Offline');
    let offline = false;
    page.read = async () => {
        if (offline) {
            throw error;
        }
        return { observedAtEpochMs: page.timers.nowMs(), rooms: [older, room] };
    };
    const stop = watchNearbyRooms(page, page);
    await page.timers.advance(0);
    expect(page.rooms).toEqual([older, room]);
    await page.timers.advance(0);
    await page.timers.advanceTo(2_000);
    expect(page.rooms).toEqual([room]);
    offline = true;
    await page.timers.advanceTo(5_000);
    expect(page.rooms).toEqual([]);
    expect(page.error).toBe(error);
    offline = false;
    await page.timers.advanceTo(10_000);
    expect(page.rooms).toEqual([room]);
    expect(page.error).toBeUndefined();
    stop();
    expect(page.timers.pendingCount()).toBe(0);
});

it('fences late replies after identity replacement and suppresses hidden-page polling', async () => {
    const page = new SearchPage();
    const pending = Promise.withResolvers<NearbyRoomObservation>();
    let next = pending.promise;
    page.read = () => next;
    const stop = watchNearbyRooms(page, page);
    next = Promise.resolve({ observedAtEpochMs: 0, rooms: [room] });
    page.logout();
    await page.timers.advance(0);
    expect(page.rooms).toEqual([room]);
    pending.resolve({ observedAtEpochMs: 0, rooms: [{ ...room, label: 'Previous identity' }] });
    await page.timers.advance(0);
    expect(page.rooms).toEqual([room]);
    page.setActive(false);
    await page.timers.advance(6_000);
    expect(page.rooms).toEqual([]);
    expect(page.timers.pendingCount()).toBe(0);
    page.setActive(true);
    await page.timers.advance(0);
    expect(page.rooms).toEqual([room]);
    stop();
    expect(page.authListeners.size + page.activityListeners.size).toBe(0);
});

it('stays stopped when an auth reset clears the view and the consumer unsubscribes immediately', async () => {
    const page = new SearchPage();
    const stop = watchNearbyRooms(page, page);
    await page.timers.advance(0);
    expect(page.rooms).toEqual([room]);
    page.onClear = stop;
    page.logout();
    await page.timers.advance(0);
    expect(page.rooms).toEqual([]);
    expect(page.timers.pendingCount()).toBe(0);
});

it('keeps only the new search when identity changes during an activity restart', async () => {
    const page = new SearchPage();
    page.active = false;
    const stop = watchNearbyRooms(page, page);
    page.onClear = () => {
        page.onClear = undefined;
        page.logout();
    };
    page.setActive(true);
    await page.timers.advance(0);
    expect(page.rooms).toEqual([room]);
    stop();
    await page.timers.advance(0);
    expect(page.timers.pendingCount()).toBe(0);
});
