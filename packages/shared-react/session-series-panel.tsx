import type { AuthSession } from '@shared/api/api-config.ts';
import type { SeriesCommand, SeriesEdit, SeriesHostView, SeriesPreview, SeriesView } from '@shared/api/group-sessions/group-session-series.ts';
import type { WeeklySeriesSchedule } from '@shared/api/group-sessions/weekly-series-schedule.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { toRoomEntryUrl } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { RallarSessionSeries } from '@shared-web/browser/rooms/sessions/rallar-session-series.ts';
import { useEffect, useMemo, useRef, useState } from 'react';

interface SessionSeriesPanelProps {
    readonly scope: StateScope;
    readonly session: AuthSession | undefined;
}

function weeklyFields(form: FormData): WeeklySeriesSchedule {
    return { firstDate: String(form.get('firstDate')), endDate: String(form.get('endDate')),
        localTime: String(form.get('localTime')), timeZone: String(form.get('timeZone')) };
}

function CalendarFields({ schedule }: { readonly schedule?: WeeklySeriesSchedule }) {
    return <>
        <label>First date<input required name="firstDate" type="date" defaultValue={schedule?.firstDate} /></label>
        <label>End date<input required name="endDate" type="date" defaultValue={schedule?.endDate} /></label>
        <label>Weekly local time<input required name="localTime" type="time" defaultValue={schedule?.localTime} /></label>
        <label>Time zone<input required name="timeZone" defaultValue={schedule?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone} /></label>
    </>;
}

export function SessionSeriesPanel({ scope, session }: SessionSeriesPanelProps) {
    const [seriesId, setSeriesId] = useState(() => new URL(location.href).searchParams.get('series'));
    const [candidate] = useState(() => crypto.randomUUID());
    const [view, setView] = useState<SeriesView>();
    const [ordinal, select] = useState<number>();
    const [host, setHost] = useState<SeriesHostView>();
    const [reviewed, setReviewed] = useState<{ edit: SeriesEdit; preview: SeriesPreview }>();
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
            select(previous => previous ?? current.occurrences[0]?.ordinal);
        }).catch(reason => { if (!controller.signal.aborted) report(toError(reason).message); });
        return () => controller.abort();
    }, [seriesId, series, version]);
    useEffect(() => {
        setHost(undefined);
        setReviewed(undefined);
        if (!session || !ordinal || !view) return;
        const controller = new AbortController();
        void series.host(ordinal, session, controller.signal).then(current => { if (!controller.signal.aborted) setHost(current); })
            .catch(() => {});
        return () => controller.abort();
    }, [series, session, ordinal, view]);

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
        setReviewed(undefined);
        refresh(value => value + 1);
    }

    if (!seriesId) return session && !session.guestRoom && <details><summary>Host a weekly series</summary>
        <form onSubmit={event => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void run(() => change({ action: 'publish', displayName: String(form.get('title')), capacity: Number(form.get('capacity')), schedule: weeklyFields(form) }));
        }}>
            <label>Series title<input required name="title" maxLength={128} /></label>
            <label>Seats per date<input required name="capacity" type="number" min={2} max={64} defaultValue={4} /></label>
            <CalendarFields />
            <button disabled={busy}>Publish weekly series</button>
        </form>{error && <p role="alert">{error}</p>}</details>;
    if (!view) return error ? <p role="alert">{error}</p> : <p role="status">Opening weekly series…</p>;
    const selected = view.occurrences.find(date => date.ordinal === ordinal);
    return <section aria-label="Weekly series">
        <h4>{view.displayName}</h4>
        <label>Series invitation<input readOnly value={location.href.split('#')[0]} /></label>
        <ul>{view.occurrences.map(date => {
            const time = new Date(date.startsAtEpochMs).toLocaleString(undefined, { timeZone: view.schedule.timeZone, dateStyle: 'medium', timeStyle: 'short' });
            const link = toRoomEntryUrl(location.href, { roomRef: date.roomRef, intent: 'preview-session', joinCode: null, participation: 'player' }).right;
            return <li key={date.ordinal}>{time} ({view.schedule.timeZone}) {date.cancelled ? 'Cancelled' : <a href={link}>Book this date</a>}</li>;
        })}</ul>
        {session && selected && <>
            <label>Manage date<select value={ordinal} onChange={event => select(Number(event.target.value))}>
                {view.occurrences.map(date => <option key={date.ordinal} value={date.ordinal}>{date.localDate}</option>)}
            </select></label>
            {host?.canManageSeries && <>
                <form key={selected.ordinal} onSubmit={event => {
                    event.preventDefault();
                    const data = new FormData(event.currentTarget);
                    const edit: SeriesEdit = { scope: data.get('apply') === 'future' ? 'future' : 'date',
                        ordinal: selected.ordinal, schedule: data.get('operation') === 'cancel' ? null : weeklyFields(data) };
                    void run(async () => {
                        const { signal } = lifetime.current;
                        const preview = await series.preview(edit, session, signal);
                        signal.throwIfAborted();
                        setReviewed({ edit, preview });
                    });
                }} onChange={() => setReviewed(undefined)}>
                    <label>Apply to<select name="apply"><option value="date">This date only</option><option value="future">This and future dates</option></select></label>
                    <label>Change<select name="operation"><option value="reschedule">Reschedule</option><option value="cancel">Cancel</option></select></label>
                    <CalendarFields schedule={{ ...view.schedule, firstDate: selected.localDate }} />
                    <button disabled={busy}>Preview changes</button>
                </form>
                {reviewed && <><ul>{reviewed.preview.changes.map(change => <li key={change.ordinal}>
                    {change.before === null ? 'New date' : new Date(change.before).toLocaleString()} · {change.outcome} · {change.bookings} bookings
                    {change.after !== null && ' · ' + new Date(change.after).toLocaleString()}
                </li>)}</ul>
                    <button disabled={busy} onClick={() => void run(() => change({ action: 'edit', edit: reviewed.edit, previewId: reviewed.preview.previewId }))}>Confirm changes</button></>}
                <form onSubmit={event => {
                    event.preventDefault();
                    const recipientId = String(new FormData(event.currentTarget).get('recipient'));
                    void run(() => change({ action: 'offer-host', ordinal: selected.ordinal, recipientId }));
                }}><label>Present participant ID<input required name="recipient" /></label><button disabled={busy}>Offer hosting for this date</button></form>
            </>}
            {host?.offer?.recipientId === session.clientId && <button disabled={busy} onClick={() => {
                if (host.offer) void run(() => change({ action: 'accept-host', ordinal: selected.ordinal, offerId: host.offer!.offerId }));
            }}>Accept hosting for this date</button>}
        </>}
        <button disabled={busy} onClick={() => refresh(value => value + 1)}>Refresh series</button>
        {error && <p role="alert">{error}</p>}
    </section>;
}
