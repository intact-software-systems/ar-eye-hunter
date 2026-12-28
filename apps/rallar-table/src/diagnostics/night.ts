import {
    createContext,
    useLayoutEffect,
    useMemo
} from 'react';

import type { RallarWsFacade } from '@shared-web/browser/rallar-realtime-facade.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import { age, count } from './measurements.ts';

type Milestone =
    | 'Alert click recovered'
    | 'Private refresh started'
    | 'Private refresh'
    | 'Private refresh failed'
    | 'Offer expired'
    | 'Offer current'
    | 'Offer uncertain'
    | 'Claim confirmed'
    | 'Claim unconfirmed'
    | 'Lobby disconnected'
    | 'Lobby reconnected'
    | 'Round disconnected'
    | 'Round retry'
    | 'Round reconnected';

interface RoundSample {
    readonly occurrence: number;
    readonly role: 'Player' | 'Spectator' | 'Summary spectator';
    readonly status: 'joining' | 'online' | 'offline' | 'denied' | 'gone';
    readonly revision: number | undefined;
    readonly sync: number | undefined;
    readonly retries: number;
}

export class Night {
    private readonly now: () => number;
    // One timestamp per known milestone keeps long evenings bounded.
    private readonly latest = new Map<Milestone, number>();
    private readonly rounds = new Set<RoundSample>();
    private consent: 'enabled' | 'disabled' | 'unknown' = 'unknown';
    private host = false;
    private online: boolean | undefined;
    private retries = 0;
    private sync: number | undefined;
    private refreshMs: number | undefined;

    constructor(now: () => number) {
        this.now = now;
    }

    observeLobby(ws: Pick<RallarWsFacade, 'onStatus'>) {
        return ws.onStatus(({ isOpen, reconnectAttempts }) => {
            if (this.online !== undefined && this.online !== isOpen) {
                this.record(isOpen ? 'Lobby reconnected' : 'Lobby disconnected');
            }
            this.online = isOpen;
            this.retries = reconnectAttempts;
        });
    }

    synchronized(host: boolean) {
        this.host = host;
        this.sync = this.now();
    }

    record(milestone: Milestone) {
        const time = this.now();
        this.latest.set(milestone, time);
        return time;
    }

    startRefresh() {
        const started = this.record('Private refresh started');
        return (failed: boolean) => {
            const end = this.record(failed ? 'Private refresh failed' : 'Private refresh');
            this.refreshMs = Math.round(end - started);
        };
    }

    setConsent(consent: 'enabled' | 'disabled' | 'unknown') {
        this.consent = consent;
    }

    observeRound(sample: RoundSample) {
        this.rounds.add(sample);
        return () => {
            this.rounds.delete(sample);
        };
    }

    report(now: number): readonly string[] {
        const lobby = this.online === undefined ? 'unknown' : this.online ? 'online' : 'offline';
        const lines = [
            'Game Night · ' + (this.host ? 'Host' : 'Guest') + ' · Server referee',
            'Event consent · ' + this.consent,
            'Lobby WebSocket · ' + lobby + ' · retries ' + count(this.retries) + ' · RTT unknown',
            'Lobby sync · ' + age(now, this.sync)
        ];
        if (this.refreshMs !== undefined) {
            lines.push('Private refresh elapsed · ' + count(this.refreshMs) + ' ms');
        }
        if (!this.rounds.size) {
            lines.push('Round · not active');
        }
        for (const round of this.rounds) {
            lines.push(
                'Round WebSocket · ' + round.role + ' · ' + round.status + ' · retries ' + count(round.retries) +
                    ' · RTT unknown',
                'Occurrence ' + count(round.occurrence) + ' · Revision ' + count(round.revision) + ' · Sync ' +
                    age(now, round.sync)
            );
        }
        for (const [milestone, time] of [...this.latest].sort((a, b) => a[1] - b[1])) {
            lines.push(milestone + ' · ' + age(now, time));
        }
        return lines;
    }
}

export const NightDiagnostics = createContext<Night | undefined>(undefined);

let active: Night | undefined;

export function useNightDiagnostics(event: RallarRoomEvent, view: RoomEvent.View | null, ws: RallarWsFacade) {
    const player = view && !view.closed ? view.principalId : undefined;
    const night = useMemo(
        () =>
            import.meta.env.VITE_TABLE_DIAGNOSTICS === 'true' && player
                ? new Night(() => performance.now())
                : undefined,
        [event, player]
    );
    useLayoutEffect(() => {
        if (night) {
            active = night;
            const stop = night.observeLobby(ws);
            return () => {
                active = undefined;
                stop();
            };
        }
    }, [night, ws]);
    useLayoutEffect(() => {
        if (view) {
            night?.synchronized(view.isOrganizer);
        }
    }, [night, view]);
    return night;
}

export function nightReport(now: number): readonly string[] {
    return active?.report(now) ?? ['Game Night · not active'];
}
