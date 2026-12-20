import { useState, useSyncExternalStore } from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import type { Studio } from '../../world/studio.ts';
import type { PlayerInput } from '../input/player-input.ts';
import { ShoreGreeting } from '../session/shore-greeting.tsx';
import { usePlayDialog } from '../session/use-play-dialog.ts';

interface FirstFriendProps {
    readonly studio: Studio;
    readonly input: PlayerInput;
    readonly id: string;
    readonly back: () => void;
    readonly dismiss: () => void;
}

export function FirstFriend({ studio, input, id, back, dismiss }: FirstFriendProps) {
    const dialog = usePlayDialog(input);
    const { world } = studio.snapshot();
    const item = world.objects.find((candidate) => candidate.id === id);
    const [name, rename] = useState('');
    const [error, warn] = useState('');
    const choice = studio.companion;
    const { bond, busy, forgetFailed, conflict, temporary } = useSyncExternalStore(choice.subscribe, choice.snapshot);
    const locked = busy || forgetFailed || conflict || !item;

    function invite(travelling: boolean) {
        if (locked || studio.room || studio.snapshot().world !== world) {
            return;
        }
        const next = name.trim();
        if (next && next !== item.name && !studio.renameShoreFriend(item, next)) {
            warn('Could not save this name. Try again or clear the name to keep the original.');
            return;
        }
        dismiss();
        back();
        void choice.choose({ world: world.id, object: id, travelling });
    }

    return (
        <dialog className="companion-menu first-friend" ref={dialog} aria-label="First friend" onCancel={back}>
            <div className="row">
                <strong>Make friends</strong>
                <button onClick={back}>Back</button>
            </div>
            <ShoreGreeting studio={studio} />
            {item && (
                <div className="companion-profile">
                    <Thumbnail item={item} />
                    <div>
                        <FriendName
                            original={item.name}
                            name={name}
                            change={(value) => {
                                rename(value);
                                warn('');
                            }}
                        />
                        <span>Home · {world.name}</span>
                    </div>
                </div>
            )}
            <p>Take your drawing along or let it rest here. Change your mind in My companion.</p>
            {error && <small role="alert">{error}</small>}
            {bond && <small>Your other friend will stay home. Find them in My friends.</small>}
            {temporary && <small role="status">This choice lasts for this session only.</small>}
            {(forgetFailed || conflict) && <small role="alert">Check your saved companion first.</small>}
            <button className="primary" disabled={locked} onClick={() => invite(true)}>Come with me</button>
            <button disabled={locked} onClick={() => invite(false)}>Stay here</button>
        </dialog>
    );
}

interface FriendNameProps {
    readonly original: string;
    readonly name: string;
    readonly change: (name: string) => void;
}

function FriendName({ original, name, change }: FriendNameProps) {
    return (
        <label>
            Friend name (optional)<input
                aria-label="Friend name"
                placeholder={original}
                value={name}
                maxLength={48}
                onChange={(event) => change(event.target.value)}
            />
        </label>
    );
}
