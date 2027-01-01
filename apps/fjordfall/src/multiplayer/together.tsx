import { Users, X } from 'lucide-react';
import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type FormEvent,
    type MouseEvent,
    type ReactNode
} from 'react';

import { FORGOTTEN_PASSWORD_HINT } from '@shared-web/browser/auth/forgotten-password-hint.ts';

import { InvitationCodeField } from '../account/invitation-code-field.tsx';
import type { AccountEntry } from '../account/sign-in.ts';
import { useSignInFailure } from '../account/use-sign-in-failure.ts';
import { PanelStep, usePanelStep } from '../controls/actions/panel-step.tsx';
import { createSketch } from '../drawing/extrusion.ts';
import { Thumbnail } from '../rules/target-picker.tsx';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { ChooseDrawings } from './choose-drawings.tsx';
import type { RoomEntry } from './connect-room.ts';
import { enterRoom } from './enter-room.ts';
import { invitationLabel, invitations, type Invitation } from './host-permissions.ts';
import { MakeGift } from './make-gift.tsx';
import './together.css';

interface TogetherProps {
    readonly studio: Studio;
    readonly expanded?: boolean;
}

type Intent = 'Host' | 'Join' | 'Show' | 'Gift' | 'Story';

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
    const [stage, prepare] = useState<FjordWorld>();
    const [intent, choose] = useState<Intent>();
    const [previous, remember] = useState<Intent>();
    const [code, setCode] = useState('');
    const [invitation, setInvitation] = useState<Invitation>('View only');
    const [capacity, setCapacity] = useState('4');
    function start(choice: Intent) {
        setInvitation(choice === 'Story' ? 'Play together' : 'View only');
        choose(choice);
    }
    if (!intent) {
        return <RoomChoice previous={previous} cancel={cancel} choose={start} />;
    }
    function back() {
        if (stage) {
            prepare(undefined);
            return;
        }
        remember(intent);
        choose(undefined);
    }

    if (intent === 'Gift') {
        return <MakeGift studio={studio} back={back} done={cancel} />;
    }
    const room = intent !== 'Join'
        ? { roomId: '', capacity: Number(capacity), invitation }
        : { roomId: code.trim() };

    const form = (
        <RoomForm {...{ studio, cancel, back, intent, room, stage }}>
            {intent !== 'Join'
                ? (
                    <HostSettings
                        stage={stage}
                        world={studio.snapshot().world}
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
    return intent === 'Show' || intent === 'Story'
        ? <ChooseDrawings intent={intent} studio={studio} back={back} next={prepare} preview={stage && form} />
        : form;
}

interface RoomFormProps extends RoomSetupProps {
    readonly back: () => void;
    readonly stage?: FjordWorld;
    readonly intent: Intent;
    readonly room: RoomEntry;
    readonly children: ReactNode;
}

function RoomForm({ studio, intent, room, back, cancel, children, stage }: RoomFormProps) {
    const form = useRoomForm(back);
    const { pending, failure, enter } = useRoomEntrance({ studio, room });
    const missingCode = intent === 'Join' && !room.roomId;
    function connect(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (missingCode) {
            return;
        }
        const account = new FormData(event.currentTarget);
        const entry = {
            username: String(account.get('username')).trim(),
            password: String(account.get('password')),
            register: account.get('account') === 'new',
            invitationCode: String(account.get('invitationCode') ?? '').trim()
        };
        const privateCanvas = intent === 'Host' && !account.has('includeCanvas');
        const { world } = studio.snapshot();
        void enter(entry, stage ?? (privateCanvas ? { ...world, sketch: createSketch() } : world));
    }

    return (
        <form ref={form} className="room-setup" onSubmit={connect}>
            <div className="together" onFocus={(event) => event.target.scrollIntoView({ block: 'nearest' })}>
                {children}
                <AccountFields asksInvitationCode={failure.asksInvitationCode} />
            </div>
            {failure.message && <p role="alert">{failure.message}</p>}
            <div className="room-actions">
                <button type="button" onClick={back}>Back</button>
                <button type="button" onClick={cancel}>Cancel</button>
                <button className="primary" disabled={missingCode || pending}>
                    {intent === 'Story'
                        ? 'Host story'
                        : stage
                        ? 'Host show'
                        : intent === 'Host'
                        ? 'Share copy'
                        : 'Join room'}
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

function useRoomEntrance({ studio, room }: Pick<RoomFormProps, 'studio' | 'room'>) {
    const [pending, setPending] = useState(false);
    const failure = useSignInFailure();
    const lifetime = useRef<AbortController>(undefined);
    useEffect(() => {
        const current = new AbortController();
        lifetime.current = current;
        return () => current.abort();
    }, []);

    async function enter(account: AccountEntry, world: FjordWorld) {
        const signal = lifetime.current?.signal;
        if (!signal || pending) {
            return;
        }
        failure.clear();
        setPending(true);
        const refusal = await enterRoom({ studio, account, room, world, signal });
        setPending(false);
        if (refusal) {
            failure.show(refusal);
        }
    }
    return { pending, failure, enter };
}

function AccountFields({ asksInvitationCode }: { readonly asksInvitationCode: boolean; }) {
    const [create, register] = useState(false);
    return (
        <>
            <div role="group" aria-label="Account" className="account-choice">
                <label>
                    <input
                        name="account"
                        type="radio"
                        value="existing"
                        checked={!create}
                        onChange={() => register(false)}
                    />I have an account
                </label>
                <label>
                    <input
                        name="account"
                        type="radio"
                        value="new"
                        checked={create}
                        onChange={() => register(true)}
                    />Create account
                </label>
            </div>
            <label>
                Username<input required name="username" autoComplete="username" />
            </label>
            <label>
                Password<input
                    required
                    name="password"
                    type="password"
                    autoComplete={create ? 'new-password' : 'current-password'}
                />
            </label>
            {create
                ? <InvitationCodeField asked={asksInvitationCode} />
                : <small>{FORGOTTEN_PASSWORD_HINT}</small>}
            <small>
                Keep the host online. The host can change roles. Want to remix? Choose Save local copy before leaving.
            </small>
        </>
    );
}

function WorldPreview({ world }: { readonly world: FjordWorld; }) {
    return (
        <div role="group" aria-label={'Sharing ' + world.name} className="host-preview">
            <strong>Share {world.name}</strong>
            <div>
                {world.objects.slice(0, 3).map((item) => (
                    <span key={item.id} role="img" aria-label={item.name}>
                        <Thumbnail item={item} fit />
                    </span>
                ))}
                {world.objects.length > 3 && <span>+{world.objects.length - 3}</span>}
                <small>
                    {world.objects.length === 1
                        ? '1 placed creation'
                        : world.objects.length + ' placed creations'}
                </small>
            </div>
            {(world.game?.quest || world.game?.outcome) && (
                <small role="group" aria-label="Adventure preview" style={{ overflowWrap: 'anywhere' }}>
                    {world.game.outcome && <strong>{world.game.outcome} ·</strong>}
                    {world.game.objectives.filter((step) =>
                        step.kind !== 'Hazard' && step.kind !== 'Spawn'
                    ).map((step) =>
                        world.objects.find((item) =>
                            item.id === step.object
                        )?.name
                    ).join(' → ')}
                </small>
            )}
            <small>The original stays on this device. Only give friends the code.</small>
        </div>
    );
}

interface HostSettingsProps {
    readonly stage?: FjordWorld;
    readonly world: FjordWorld;
    readonly invitation: Invitation;
    readonly setInvitation: (invitation: Invitation) => void;
    readonly capacity: string;
    readonly setCapacity: (capacity: string) => void;
}

function HostSettings({ stage, world, invitation, setInvitation, capacity, setCapacity }: HostSettingsProps) {
    const { role, hint } = invitations[invitation];
    return (
        <>
            {stage
                ? <StagePreview stage={stage} />
                : <WorldPreview world={world} />}
            <label>
                Invitation preset<select
                    className="invitation-preset"
                    autoFocus
                    value={invitation}
                    onChange={(event) => {
                        const choice = event.target.value;
                        if (Object.hasOwn(invitations, choice)) {
                            setInvitation(choice as Invitation);
                        }
                    }}
                >
                    {Object.keys(invitations).map((name) => (
                        <option key={name} value={name}>{invitationLabel(name)}</option>
                    ))}
                </select>
            </label>
            <small aria-live="polite">New friends start as {role}. {hint}</small>
            <small>Guests can save an editable copy, even while watching.</small>
            {!stage && (
                <>
                    <label>
                        Include my drawing canvas<input type="checkbox" name="includeCanvas" />
                    </label>
                    <small>
                        Leave unchecked for a blank shared canvas. Personal portals, stories and companion memories stay
                        here.
                    </small>
                </>
            )}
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

interface ChoiceProps {
    readonly previous: Intent | undefined;
    readonly choose: (intent: Intent) => void;
    readonly cancel: RoomSetupProps['cancel'];
}
function RoomChoice({ previous, choose, cancel }: ChoiceProps) {
    return (
        <div className="room-choice">
            <button autoFocus={previous === 'Host'} onClick={() => choose('Host')}>Host</button>
            <span>Share a copy of your current world.</span>
            <button autoFocus={previous === 'Join'} onClick={() => choose('Join')}>Join</button>
            <span>Enter a friend’s room code.</span>
            <button autoFocus={previous === 'Show'} onClick={() => choose('Show')}>Put on a show</button>
            <span>Invite friends to a private visit with selected drawings.</span>
            <button autoFocus={previous === 'Story'} onClick={() => choose('Story')}>Tell a story</button>
            <span>Give a friend a first flight with two endings.</span>
            <button autoFocus={previous === 'Gift'} onClick={() => choose('Gift')}>Make a gift</button>
            <span>Save one drawing for a friend to edit.</span>
            <button onClick={cancel}>Cancel</button>
        </div>
    );
}
function StagePreview({ stage }: { readonly stage: FjordWorld; }) {
    return (
        <>
            <div className="performers preview">
                {stage.objects.map((item) => (
                    <span key={item.id}>
                        <Thumbnail fit item={item} />
                        {item.name}
                    </span>
                ))}
            </div>
            <small>Keep the code private. Only these miniatures go on stage. Your originals stay here.</small>
            {stage.game
                ? (
                    <small>
                        {stage.game.outcome} · {stage.game.instructions}{' '}
                        Play together to pilot Star. Re-enter to try the other ending.
                    </small>
                )
                : <small>Choose Play together for a duet. In Play, interact to dance and sing.</small>}
        </>
    );
}
