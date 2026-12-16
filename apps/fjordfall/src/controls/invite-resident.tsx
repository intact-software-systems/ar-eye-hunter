import {
    useEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { resolveGuestActivity, type ResidentGuest } from '../play/resident-guest.ts';
import { Thumbnail } from '../rules/rule-editor.tsx';
import { ResidentPortrait } from '../terrain/resident-choice.tsx';
import type { ResidentName } from '../terrain/residents.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import type { PlayerInput } from './player-input.ts';

interface InvitationProps {
    readonly name: ResidentName;
    readonly objects: readonly WorldObject[];
    readonly input: PlayerInput;
    readonly invite: (id: string | undefined) => void;
    readonly invitedTo: string | undefined;
}

interface Destination {
    readonly item: WorldObject;
    readonly kind: ResidentGuest['kind'];
    readonly label: string;
}

interface InvitationDialogProps extends Omit<InvitationProps, 'objects'> {
    readonly destinations: readonly Destination[];
    readonly close: () => void;
}

const activity = { sit: 'Sit on ', pass: 'Walk through ', ride: 'Ride with me on ' };

export function InviteResident({ objects, ...props }: InvitationProps) {
    const [open, show] = useState(false);
    const destinations = useMemo(() => computeDestinations(objects), [objects]);
    if (!destinations.length) {
        return null;
    }
    return (
        <>
            <button onClick={() => show(true)}>Invite {props.name}</button>
            {open && <InvitationDialog {...props} destinations={destinations} close={() => show(false)} />}
        </>
    );
}

function InvitationDialog({ input, name, invite, invitedTo, destinations, close }: InvitationDialogProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const node = dialog.current!;
        document.exitPointerLock?.();
        input.clear();
        input.previewing = true;
        node.showModal();
        return () => {
            node.close();
            input.clear();
            input.previewing = false;
        };
    }, [input]);
    function choose(id: string | undefined) {
        invite(id);
        close();
    }
    return (
        <dialog className="swim-workshop resident-visit" aria-label={'Invite ' + name} ref={dialog} onCancel={close}>
            <div className="row">
                <strong>Invite {name}</strong>
                <button onClick={close}>Back</button>
            </div>
            <div className="resident-tip">
                <ResidentPortrait name={name} />
                <p>
                    {destinations.some(({ kind }) => kind === 'sit') && 'Pick a seat for me. '}
                    {destinations.some(({ kind }) => kind === 'pass') && 'Open the door with Interact to let me in. '}
                    {destinations.some(({ kind }) => kind === 'ride') && 'I’ll hop on when you ride. '}
                    {invitedTo && 'I’ll stay until you send me home or leave Play.'}
                </p>
            </div>
            {invitedTo && <button onClick={() => choose(undefined)}>Send {name} home</button>}
            {destinations.map(({ item, label }) => (
                <button
                    key={item.id}
                    aria-pressed={item.id === invitedTo}
                    onClick={() => choose(item.id)}
                >
                    <Thumbnail item={item} />
                    {label}
                </button>
            ))}
        </dialog>
    );
}

function computeDestinations(objects: readonly WorldObject[]): Destination[] {
    const destinations: Destination[] = [];
    const names = new Set<string>();
    const duplicates = new Set<string>();
    for (const item of objects) {
        const kind = resolveGuestActivity(item);
        if (kind) {
            const label = activity[kind] + item.name;
            if (names.has(label)) {
                duplicates.add(label);
            }
            names.add(label);
            destinations.push({ item, kind, label });
        }
    }
    return destinations.map((place) => {
        const { item, label } = place;
        return duplicates.has(label)
            ? { ...place, label: label + ' · ' + Math.round(item.x) + ', ' + Math.round(item.z) }
            : place;
    });
}
