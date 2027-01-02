import {
    useEffect,
    useId,
    useRef,
    useState,
    type SubmitEvent
} from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import { NearbyAdvertisement } from '@shared-web/browser/rooms/nearby/nearby-advertisement.ts';
import { toScopedRoomKey } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { JoinRequests } from './join-requests.tsx';

export interface NearbyHostProps {
    readonly roomRef: GroupRef;
    /** What the host's screen calls the room, such as “table” or “party”. */
    readonly subject: string;
}

type HostView =
    | { readonly step: 'hidden'; readonly ended: NearbyAdvertisement.State['status'] | undefined; }
    | { readonly step: 'explaining'; readonly invalid: boolean; }
    | {
        readonly step: 'visible';
        readonly label: string;
        readonly advertisement: NearbyAdvertisement.State | { readonly status: 'starting'; };
    };

const nameLimit = 32;

/** Nobody nearby finds the room until its host turns this on. Every new screen starts hidden, and nothing is remembered. */
export function NearbyHost(props: NearbyHostProps) {
    return <PeopleNearby key={toScopedRoomKey(props.roomRef)} {...props} />;
}

function PeopleNearby({ roomRef, subject }: NearbyHostProps) {
    const { view, setView, turnOn, turnOff } = useAdvertisement(roomRef);
    const headingId = useId();
    const heading = useRef<HTMLHeadingElement>(null);
    /** The pressed button leaves the screen, so the keyboard and the screen reader go on from the section's start. */
    function moveOn(action: () => void) {
        heading.current?.focus();
        action();
    }
    return (
        <section className="nearby-panel" aria-labelledby={headingId}>
            <h2 id={headingId} ref={heading} tabIndex={-1}>People nearby</h2>
            <p role="status" className={view.step === 'visible' ? 'nearby-visible' : undefined}>
                {toStatusText(view, subject)}
            </p>
            {view.step === 'hidden' && (
                <button
                    type="button"
                    onClick={() => moveOn(() => setView({ step: 'explaining', invalid: false }))}
                >
                    Let people nearby find this {subject}
                </button>
            )}
            {view.step === 'explaining' && (
                <OptIn
                    subject={subject}
                    invalid={view.invalid}
                    turnOn={(label) => moveOn(() => turnOn(label))}
                    decline={() => moveOn(() => setView({ step: 'hidden', ended: undefined }))}
                />
            )}
            {view.step === 'visible' && (
                <>
                    <button type="button" onClick={() => moveOn(turnOff)}>Turn off</button>
                    {view.advertisement.status === 'active' && (
                        <>
                            <p>
                                Room code <code>{view.advertisement.handle.slice(0, 6)}</code>{' '}
                                People nearby see the same code.
                            </p>
                            <JoinRequests roomRef={roomRef} />
                        </>
                    )}
                </>
            )}
        </section>
    );
}

function useAdvertisement(roomRef: GroupRef) {
    const stop = useRef<ReturnType<typeof NearbyAdvertisement.start> | undefined>(undefined);
    const [view, setView] = useState<HostView>({ step: 'hidden', ended: undefined });
    useEffect(() => () => {
        const withdraw = stop.current;
        stop.current = undefined;
        void withdraw?.();
    }, []);

    function turnOn(label: string) {
        const session = rallar.session();
        if (!session) {
            setView({ step: 'hidden', ended: 'unavailable' });
            return;
        }
        try {
            setView({ step: 'visible', label, advertisement: { status: 'starting' } });
            stop.current = NearbyAdvertisement.start({
                roomRef,
                session,
                auth: rallar.auth,
                label,
                onChange: (advertisement) => {
                    if (stop.current) {
                        setView(toHostView(label, advertisement));
                    }
                }
            });
        }
        catch {
            setView({ step: 'explaining', invalid: true });
        }
    }

    return { view, setView, turnOn, turnOff: () => void stop.current?.() };
}

/** An uncertain state without an error is a withdrawal on its way. Every other state but active and paused is the end. */
function toHostView(label: string, advertisement: NearbyAdvertisement.State): HostView {
    const { status } = advertisement;
    return status === 'active' || status === 'paused' || status === 'uncertain' && !advertisement.error
        ? { step: 'visible', label, advertisement }
        : { step: 'hidden', ended: status };
}

function toStatusText(view: HostView, subject: string): string {
    const mayStay = 'It can stay in the list for up to a minute.';
    if (view.step === 'visible') {
        switch (view.advertisement.status) {
            case 'starting':
                return 'Turning on…';
            case 'active':
                return `Visible nearby as “${view.label}”.`;
            case 'paused':
                return `Paused, and open requests have ended. This ${subject} is back in the list, with a new code, ` +
                    'when this page is open and online.';
            default:
                return `Taking this ${subject} off the list. ${mayStay}`;
        }
    }
    const hidden = `This ${subject} is hidden. Only people with the link can join.`;
    switch (view.step === 'hidden' ? view.ended : undefined) {
        case 'uncertain':
            return `Could not confirm that this ${subject} is off the list. ${mayStay}`;
        case 'limit':
            return 'The list is full right now. Try again in a moment. ' + hidden;
        case 'unavailable':
            return 'People nearby cannot be reached on this connection right now. ' + hidden;
        case 'error':
            return 'That did not work. Try again. ' + hidden;
        default:
            return hidden;
    }
}

interface OptInProps {
    readonly subject: string;
    readonly invalid: boolean;
    turnOn(label: string): void;
    decline(): void;
}

function OptIn({ subject, invalid, turnOn, decline }: OptInProps) {
    const hint = useId();
    function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault();
        turnOn(String(new FormData(event.currentTarget).get('label')).trim());
    }
    return (
        <form onSubmit={submit}>
            <dl>
                <dt>What they see</dt>
                <dd>The name you type below, whether a seat is free and a short code. Not your own name.</dd>
                <dt>Who can see it</dt>
                <dd>
                    Anyone on the same internet connection. At home that is your household. In a café, hotel or
                    workplace, or on mobile data, it can be strangers too.
                </dd>
                <dt>Who gets in</dt>
                <dd>
                    Nobody from the list gets in until you approve them. You see the name they type and a code first.
                </dd>
                <dt>How it stops</dt>
                <dd>
                    Turn it off, or leave. It pauses while this page is in the background: open requests end, and the
                    code changes. This {subject} can then stay in the list for up to a minute.
                </dd>
            </dl>
            <label>
                Name to show nearby
                <input name="label" required maxLength={nameLimit} autoComplete="off" aria-describedby={hint} />
            </label>
            <p id={hint} className="nearby-hint">For example “Green sofa”.</p>
            {invalid && <p role="alert">Type a name of up to {nameLimit} characters.</p>}
            <div className="nearby-choices">
                <button>Turn on</button>
                <button type="button" onClick={decline}>Not now</button>
            </div>
        </form>
    );
}
