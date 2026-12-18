import { useSyncExternalStore } from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import type { Studio } from '../../world/studio.ts';
import type { PlayerInput } from '../input/player-input.ts';
import { ShoreGreeting } from './shore-greeting.tsx';
import { usePlayDialog } from './use-play-dialog.ts';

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
    const choice = studio.companion;
    const { bond, busy, forgetFailed, conflict, temporary } = useSyncExternalStore(choice.subscribe, choice.snapshot);
    const locked = busy || forgetFailed || conflict || !item;

    function invite(travelling: boolean) {
        if (locked || studio.room || studio.snapshot().world !== world) {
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
                        <strong>{item.name}</strong>
                        <span>Home · {world.name}</span>
                    </div>
                </div>
            )}
            <p>Take your drawing along or let it rest here. Change your mind in My companion.</p>
            {bond && <small>Your other friend will stay home. Find them in My friends.</small>}
            {temporary && <small role="status">This choice lasts for this session only.</small>}
            {(forgetFailed || conflict) && <small role="alert">Check your saved companion first.</small>}
            <button className="primary" disabled={locked} onClick={() => invite(true)}>Come with me</button>
            <button disabled={locked} onClick={() => invite(false)}>Stay here</button>
        </dialog>
    );
}
