import { Users, X } from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    useState,
    type FormEvent,
    type MouseEvent,
    type ReactNode
} from 'react';

import { PanelStep, usePanelStep } from '../controls/actions/panel-step.tsx';
import { createSketch } from '../drawing/extrusion.ts';
import type { Studio } from '../world/studio.ts';
import type { Login } from './connect-room.ts';
import { invitations, type Invitation } from './host-permissions.ts';
import { RoomSession } from './room-session.ts';
import './together.css';

interface TogetherProps {
    readonly studio: Studio;
    readonly expanded?: boolean;
}

type Intent = 'Host' | 'Join';

interface RoomSetupProps {
    readonly studio: Studio;
    readonly cancel: (event: MouseEvent<HTMLButtonElement>) => void;
}

export function Together({ studio, expanded }: TogetherProps) {
    const step = usePanelStep();
    if (expanded) {
        return <RoomSetup studio={studio} cancel={(event) => event.currentTarget.closest('dialog')?.close()} />;
    }

    return (
        <>
            <button disabled={studio.snapshot().status !== 'Saved'} onClick={step.open}>
                <Users />Together
            </button>
            {step.origin && (
                <PanelStep origin={step.origin} label="Play together" className="room-panel" close={step.close}>
                    <div className="row">
                        <strong>Play together</strong>
                        <button
                            aria-label="Close"
                            onClick={() => {
                                step.origin?.panel?.close();
                                step.close();
                            }}
                        >
                            <X />
                        </button>
                    </div>
                    <RoomSetup studio={studio} cancel={step.close} />
                </PanelStep>
            )}
        </>
    );
}

function RoomSetup({ studio, cancel }: RoomSetupProps) {
    const [intent, choose] = useState<Intent>();
    const [previous, remember] = useState<Intent>();
    const [code, setCode] = useState('');
    const [invitation, setInvitation] = useState<Invitation>('View only');
    const [capacity, setCapacity] = useState('4');
    if (!intent) {
        return (
            <div className="room-choice">
                <button autoFocus={previous === 'Host'} onClick={() => choose('Host')}>Host</button>
                <span>Share a copy of your current world.</span>
                <button autoFocus={previous === 'Join'} onClick={() => choose('Join')}>Join</button>
                <span>Enter a friend’s room code.</span>
                <button onClick={cancel}>Cancel</button>
            </div>
        );
    }

    function back() {
        remember(intent);
        choose(undefined);
    }

    const room = intent === 'Host'
        ? { roomId: '', capacity: Number(capacity), invitation }
        : { roomId: code.trim() };

    return (
        <RoomForm {...{ studio, cancel, back, intent, room }}>
            {intent === 'Host'
                ? (
                    <HostSettings
                        world={studio.snapshot().world.name}
                        {...{ invitation, setInvitation, capacity, setCapacity }}
                    />
                )
                : (
                    <label>
                        Room code<input
                            autoFocus
                            required
                            value={code}
                            onChange={(event) => setCode(event.target.value)}
                        />
                    </label>
                )}
        </RoomForm>
    );
}

interface RoomFormProps extends RoomSetupProps {
    readonly back: () => void;
    readonly intent: Intent;
    readonly room: Pick<Login, 'roomId' | 'capacity' | 'invitation'>;
    readonly children: ReactNode;
}

function RoomForm({ studio, intent, room, back, cancel, children }: RoomFormProps) {
    const form = useRoomForm(back);
    const missingCode = intent === 'Join' && !room.roomId;
    function connect(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (missingCode) {
            return;
        }
        const account = new FormData(event.currentTarget);
        const login = {
            ...room,
            username: String(account.get('username')).trim(),
            password: String(account.get('password')),
            register: account.has('register')
        };
        const privateCanvas = intent === 'Host' && !account.has('includeCanvas');
        void studio.join((world) =>
            RoomSession.open(login, privateCanvas ? { ...world, sketch: createSketch() } : world)
        );
    }

    return (
        <form ref={form} className="room-setup" onSubmit={connect}>
            <div className="together" onFocus={(event) => event.target.scrollIntoView({ block: 'nearest' })}>
                {children}
                <AccountFields />
            </div>
            <div className="room-actions">
                <button type="button" onClick={back}>Back</button>
                <button type="button" onClick={cancel}>Cancel</button>
                <button className="primary" disabled={missingCode}>
                    {intent === 'Host' ? 'Share copy' : 'Join room'}
                </button>
            </div>
        </form>
    );
}

function useRoomForm(back: () => void) {
    const form = useRef<HTMLFormElement>(null);
    useLayoutEffect(() => {
        const panel = form.current?.closest('dialog');
        function escape(event: Event) {
            event.preventDefault();
            event.stopImmediatePropagation();
            back();
        }
        panel?.addEventListener('cancel', escape, true);
        return () => panel?.removeEventListener('cancel', escape, true);
    }, [back]);

    return form;
}

function AccountFields() {
    return (
        <>
            <label>
                Username<input required name="username" autoComplete="username" />
            </label>
            <label>
                Password<input required name="password" type="password" autoComplete="current-password" />
            </label>
            <label>
                Create account<input type="checkbox" name="register" />
            </label>
            <small>
                Keep the host online. The host can change roles. Save a local copy before leaving to keep changes.
            </small>
        </>
    );
}

interface HostSettingsProps {
    readonly world: string;
    readonly invitation: Invitation;
    readonly setInvitation: (invitation: Invitation) => void;
    readonly capacity: string;
    readonly setCapacity: (capacity: string) => void;
}

function HostSettings({ world, invitation, setInvitation, capacity, setCapacity }: HostSettingsProps) {
    const { role, hint } = invitations[invitation];
    return (
        <>
            <span>
                Share <strong>{world}</strong>{' '}
                and its placed creations. The original stays on this device. Only give friends the code.
            </span>
            <label>
                Invitation preset<select
                    autoFocus
                    value={invitation}
                    onChange={(event) => {
                        const choice = event.target.value;
                        if (Object.hasOwn(invitations, choice)) {
                            setInvitation(choice as Invitation);
                        }
                    }}
                >
                    {Object.keys(invitations).map((name) => <option key={name}>{name}</option>)}
                </select>
            </label>
            <small aria-live="polite">New friends start as {role}. {hint}</small>
            <small>Guests can save an editable copy, even with View only.</small>
            <label>
                Include my drawing canvas<input type="checkbox" name="includeCanvas" />
            </label>
            <small>
                Leave unchecked for a blank shared canvas. Personal portals, stories and companion memories stay here.
            </small>
            <label>
                Room capacity<input
                    type="number"
                    required
                    min={2}
                    max={16}
                    value={capacity}
                    onChange={(event) => setCapacity(event.target.value)}
                />
            </label>
            <small>2–16 people, including you.</small>
        </>
    );
}
