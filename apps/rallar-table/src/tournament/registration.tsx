import { useState } from 'react';

import { entrantLimit, entrantNameLength, type TournamentEntrant, type TournamentView } from './roster.ts';
import type { TournamentActions } from './use-tournament.ts';

interface RegistrationProps extends TournamentActions {
    readonly view: TournamentView;
    readonly name: string;
}

export function Registration({ view, organizer, name, submit }: RegistrationProps) {
    const canEnter = !view.entrants.some((player) => player.mine || player.requestedByMe);
    const room = view.entrants.length < entrantLimit;
    const present = view.entrants.filter((player) => player.present).length;
    return (
        <>
            <p className="registration-summary">
                {present} present · {view.entrants.length} of {entrantLimit} registered
            </p>
            <p>
                Use the number beside your name to identify your place. Public screens show numbers unless you agree to
                share a name.
            </p>
            {room && canEnter && <NameForm action="register" name={name} submit={submit} />}
            {room && organizer && <NameForm action="add" name="" submit={submit} />}
            <h2>Entrants</h2>
            {!view.entrants.length && <p>No players registered yet.</p>}
            <ul aria-label="Entrants">
                {view.entrants.map((player) => (
                    <Entrant
                        key={player.id}
                        player={player}
                        organizer={organizer}
                        submit={submit}
                        canClaim={canEnter}
                    />
                ))}
            </ul>
        </>
    );
}

type NameFormProps =
    & Pick<TournamentActions, 'submit'>
    & (
        | { readonly action: 'add' | 'register'; readonly name: string; }
        | { readonly action: 'rename'; readonly name: string; readonly player: TournamentEntrant; done(): void; }
    );

function NameForm(props: NameFormProps) {
    const { action, submit } = props;
    const needsShortName = props.name.length > entrantNameLength;
    const [name, change] = useState(needsShortName ? '' : props.name);
    const [publicName, publish] = useState(props.action === 'rename' && props.player.publicName);
    const adding = action === 'add';
    async function save() {
        const input = { name: name.trim(), publicName };
        if (props.action === 'rename') {
            if (await submit({ type: 'rename', id: props.player.id, ...input })) {
                props.done();
            }
        }
        else if (await submit({ type: props.action, ...input })) {
            change('');
            publish(false);
        }
    }
    return (
        <form
            className="entrant-name"
            onSubmit={(event) => {
                event.preventDefault();
                void save();
            }}
        >
            {needsShortName && <p>Choose a shorter tournament name of up to {entrantNameLength} characters.</p>}
            <label>
                {adding ? 'Player without a device' : action === 'register' ? 'Your tournament name' : 'Player name'}
                <input
                    required
                    autoComplete="off"
                    maxLength={entrantNameLength}
                    value={name}
                    onChange={(event) => change(event.target.value)}
                />
            </label>
            <label className="night-size">
                <input type="checkbox" checked={publicName} onChange={(event) => publish(event.target.checked)} />
                {adding || (props.action === 'rename' && !props.player.mine)
                    ? 'Player agrees to show this name publicly'
                    : 'Show my name on the TV and roster'}
            </label>
            <button disabled={!name.trim()}>
                {adding ? 'Add player' : action === 'register' ? 'Register myself' : 'Save'}
            </button>
            {props.action === 'rename' && <button type="button" onClick={props.done}>Cancel</button>}
        </form>
    );
}

interface EntrantProps extends TournamentActions {
    readonly player: TournamentEntrant;
    readonly canClaim: boolean;
}

function Entrant({ player, organizer, submit, canClaim }: EntrantProps) {
    const [editing, edit] = useState(false);
    const [removing, remove] = useState(false);
    const { id, personal, mine, present, label, claim } = player;
    const editable = mine || (organizer && !personal);
    return (
        <li>
            <div>
                <bdi>#{id} · {label}</bdi>
                <p>{mine ? 'Your entry' : personal ? 'Personal device' : 'Shared station'}</p>
            </div>
            {organizer
                ? (
                    <label className="night-size">
                        <input
                            type="checkbox"
                            checked={present}
                            onChange={() => submit({ type: 'attendance', id, present: !present })}
                        />
                        Present
                    </label>
                )
                : !present && <span>Away</span>}
            {editable && (editing
                ? <NameForm action="rename" player={player} name={label} submit={submit} done={() => edit(false)} />
                : <button onClick={() => edit(true)}>Edit</button>)}
            {(organizer || mine) && (removing
                ? (
                    <>
                        <button onClick={() => submit({ type: 'withdraw', id })}>Confirm withdrawal</button>
                        <button onClick={() => remove(false)}>Cancel</button>
                    </>
                )
                : <button onClick={() => remove(true)}>Withdraw</button>)}
            {!personal && canClaim && !claim && (
                <button onClick={() => submit({ type: 'claim', id })}>Use this phone</button>
            )}
            {claim && (organizer
                ? (
                    <>
                        <p>Check the code on the requesting phone · {claim}</p>
                        <button onClick={() => submit({ type: 'approve', id })}>Approve</button>
                        <button onClick={() => submit({ type: 'reject', id })}>Reject</button>
                    </>
                )
                : <p>Waiting for approval · {claim}</p>)}
        </li>
    );
}
