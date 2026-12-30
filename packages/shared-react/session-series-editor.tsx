import { SeriesDateControls } from './series-date-controls.tsx';
import type { SeriesCommand, SeriesView } from '@shared/api/group-sessions/group-session-series.ts';
import { StandbyInvitation } from './live-standby/standby-invitation.tsx';
import { CalendarFields, weeklyFields } from './series-calendar-fields.tsx';
import { toError } from '@shared/resilience/to-error.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { toRoomEntryUrl } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { RallarSessionSeries } from '@shared-web/browser/rooms/sessions/rallar-session-series.ts';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { SessionSeriesPanelProps } from './session-series-panel.tsx';

export function SessionSeriesEditor({ scope, session, maxPlayers }: SessionSeriesPanelProps) {
    const [seriesId, setSeriesId] = useState(() => new URL(location.href).searchParams.get('series'));
    const [candidate] = useState(() => crypto.randomUUID());
    const [view, setView] = useState<SeriesView>();
    const [ordinal, select] = useState<number>();
    const requestedOrdinal = Number(new URL(location.href).searchParams.get('date'));
    const [version, refresh] = useState(0);
    const [error, report] = useState('');
    const [busy, setBusy] = useState(false);
    const pending = useRef<{ key: string; requestId: string } | null>(null);
    const series = useMemo(() => new RallarSessionSeries(scope, seriesId ?? candidate), [scope, seriesId, candidate]);
    const lifetime = useRef(new AbortController());
    useEffect(() => {
        const controller = new AbortController();
        lifetime.current = controller;
        return () => controller.abort();
    }, [series, session?.sessionId]);
    useEffect(() => {
        if (seriesId && session) return series.watch(rallar, () => refresh(value => value + 1));
    }, [series, seriesId, session?.sessionId]);

    useEffect(() => {
        if (!seriesId) return;
        const controller = new AbortController();
        void series.read(controller.signal).then(current => {
            if (controller.signal.aborted) return;
            setView(current);
            select(previous => current.occurrences.find(date => date.ordinal === (previous ?? requestedOrdinal))?.ordinal ?? current.occurrences[0]?.ordinal);
        }).catch(reason => { if (!controller.signal.aborted) report(toError(reason).message); });
        return () => controller.abort();
    }, [seriesId, series, version, requestedOrdinal]);
    async function run(action: () => Promise<void>) {
        if (busy) return;
        setBusy(true);
        report('');
        const { signal } = lifetime.current;
        try { await action(); }
        catch (reason) { if (!signal.aborted) report(toError(reason).message); }
        finally { if (!signal.aborted) setBusy(false); }
    }
    async function change(command: SeriesCommand) {
        if (!session) return;
        const key = JSON.stringify([session.clientId, command]);
        if (pending.current?.key !== key) pending.current = { key, requestId: crypto.randomUUID() };
        const { signal } = lifetime.current;
        await series.change(command, pending.current.requestId, session, signal);
        signal.throwIfAborted();
        pending.current = null;
        if (command.action === 'publish') {
            const url = new URL(location.href);
            url.searchParams.set('series', candidate);
            url.hash = '';
            history.replaceState(null, '', url);
            setSeriesId(candidate);
        }
        refresh(value => value + 1);
    }

    if (!seriesId) return session && !session.guestRoom && <>
        <form aria-label="Publish weekly series" onSubmit={event => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void run(() => change({ action: 'publish', displayName: String(form.get('title')), capacity: Number(form.get('capacity')),
                ...(form.has('liveStandby') && { liveStandby: true }), schedule: weeklyFields(form) }));
        }}>
            <label>Series title<input required name="title" maxLength={128} /></label>
            <label>Seats per date<input required name="capacity" type="number" min={2} max={maxPlayers} defaultValue={4} /></label>
            <label><input type="checkbox" name="liveStandby" />Allow live standby for dates in this series</label>
            <CalendarFields />
            <button disabled={busy}>Publish weekly series</button>
        </form>{error && <p role="alert">{error}</p>}</>;
    if (!view) return error ? <p role="alert">{error}</p> : <p role="status">Opening weekly series…</p>;
    const invitation = new URL(location.pathname, location.origin);
    invitation.searchParams.set('series', view.seriesId);
    const selected = view.occurrences.find(date => date.ordinal === ordinal);
    return <section aria-label="Weekly series">
        <h4>{view.displayName}</h4>
        <StandbyInvitation enabled={Boolean(view.liveStandby)} />
        <label>Series invitation<input readOnly value={invitation.href} /></label>
        <ul>{view.occurrences.map(date => {
            const time = new Date(date.startsAtEpochMs).toLocaleString(undefined, { timeZone: view.schedule.timeZone, dateStyle: 'medium', timeStyle: 'short' });
            const link = toRoomEntryUrl(location.href, { roomRef: date.roomRef, intent: 'preview-session', joinCode: null, participation: 'player' }).right;
            const booking = link && new URL(link);
            if (booking) {
                booking.searchParams.set('series', view.seriesId);
                booking.searchParams.set('date', String(date.ordinal));
            }
            return <li key={date.ordinal}>{time} ({view.schedule.timeZone}) {date.cancelled ? 'Cancelled' : <a href={booking?.toString()}>Book this date</a>}</li>;
        })}</ul>
        {session && selected && <>
            <label>Manage date<select value={ordinal} onChange={event => select(Number(event.target.value))}>
                {view.occurrences.map(date => <option key={date.ordinal} value={date.ordinal}>{date.localDate}</option>)}
            </select></label>
            <SeriesDateControls key={JSON.stringify([view.seriesId, view.revision, selected.ordinal, session.sessionId])} series={series} session={session} selected={selected} view={view} busy={busy} run={run} change={change} />
        </>}
        <button disabled={busy} onClick={() => refresh(value => value + 1)}>Refresh series</button>
        {error && <p role="alert">{error}</p>}
    </section>;
}
