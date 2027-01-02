import { useRef, useState, type SubmitEvent } from 'react';

import { SCREEN_NAME } from '../audience/resolve-guest-sender.ts';
import { isTakenUp } from '../show/scene.ts';
import { inviteGuest } from './guest-turn.ts';
import type { HostStage } from './host-stage.ts';
import type { HostedShow, PresentGuest } from './hosted-show.ts';

interface InTheRoomProps {
    readonly stage: HostStage;
    readonly hosted: HostedShow;
    readonly present: readonly PresentGuest[] | undefined;
    readonly isDisabled: boolean;
}

/** Everyone who is here now, and the way up on stage for a guest who has not asked anything. */
export function InTheRoom({ stage, hosted, present, isDisabled }: InTheRoomProps) {
    const title = useRef<HTMLHeadingElement>(null);
    // The guest then has the stage and the button rests, so the focus goes to what stays.
    const invite = (guest: PresentGuest) => {
        title.current?.focus();
        stage.update((show) => inviteGuest(show, guest));
    };
    return (
        <>
            <h3 ref={title} tabIndex={-1}>In the room{present && `: ${present.length}`}</h3>
            {!present && <p>Shown as soon as this page is connected.</p>}
            {present?.length === 0 && <p>Nobody yet</p>}
            {present && present.length > 0 && (
                <ul className="present">
                    {present.map(({ principalId, name }) => <li key={principalId}>{name}</li>)}
                </ul>
            )}
            {/* Only its name tells the big screen from a guest. A guest of that name comes up from a question. */}
            <InviteForm
                guests={present?.filter(({ name }) => name !== SCREEN_NAME) ?? []}
                isDisabled={isDisabled || isTakenUp(hosted.show.scene)}
                invite={invite}
            />
        </>
    );
}

interface InviteFormProps {
    readonly guests: readonly PresentGuest[];
    readonly isDisabled: boolean;
    invite(guest: PresentGuest): void;
}

function InviteForm({ guests, isDisabled, invite }: InviteFormProps) {
    const [chosenId, setChosenId] = useState('');
    // A guest who has left is chosen no longer.
    const chosen = guests.find(({ principalId }) => principalId === chosenId);
    const submit = (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (chosen) {
            setChosenId('');
            invite(chosen);
        }
    };
    return (
        <form className="actions invite" onSubmit={submit}>
            <select
                aria-label="Guest to invite up"
                value={chosen?.principalId ?? ''}
                disabled={isDisabled || guests.length === 0}
                onChange={(event) => setChosenId(event.target.value)}
            >
                <option value="">Choose a guest</option>
                {guests.map(({ principalId, name }) => <option key={principalId} value={principalId}>{name}</option>)}
            </select>
            <button type="submit" disabled={isDisabled || !chosen}>Invite up</button>
        </form>
    );
}
