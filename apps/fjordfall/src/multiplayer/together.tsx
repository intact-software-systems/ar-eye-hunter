import { Users } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Studio } from '../world/studio.ts';
import { invitations, type Invitation } from './host-permissions.ts';
import { RoomSession } from './room-session.ts';
import './together.css';

export function Together({ studio, expanded = false }: { expanded?: boolean; studio: Studio; }) {
    const [open, setOpen] = useState(expanded);
    const [code, setCode] = useState('');
    const [invitation, choose] = useState<Invitation>('Build together');
    function connect(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void studio.join((world) =>
            RoomSession.open({
                username: String(form.get('username')).trim(),
                password: String(form.get('password')),
                capacity: Number(form.get('capacity') ?? 4),
                invitation: code.trim() ? undefined : invitation,
                register: form.has('register'),
                roomId: code.trim()
            }, world)
        );
    }
    if (!open) {
        return (
            <button disabled={studio.snapshot().status !== 'Saved'} onClick={() => setOpen(true)}>
                <Users />Together
            </button>
        );
    }
    return (
        <form className="together" onSubmit={connect}>
            <p>
                Keep the host online. Share the code only with friends. The owner can change roles. Export before
                leaving to save changes.
            </p>
            <label>
                Username<input required name="username" autoComplete="username" />
            </label>
            <label>
                Password<input required name="password" type="password" autoComplete="current-password" />
            </label>
            <label>
                Create account<input type="checkbox" name="register" />
            </label>
            <label>
                Room code<input
                    value={code}
                    placeholder="Blank to host"
                    onChange={(event) => setCode(event.target.value)}
                />
            </label>
            {!code.trim() && (
                <>
                    <label className="invitation-preset">
                        Invitation preset<select
                            value={invitation}
                            onChange={(event) => choose(event.target.value as Invitation)}
                        >
                            {Object.keys(invitations).map((name) => <option key={name}>{name}</option>)}
                        </select>
                    </label>
                    <small>{invitations[invitation].hint}</small>
                    <label>
                        Room capacity<input type="number" required name="capacity" defaultValue={4} min={2} max={16} />
                    </label>
                </>
            )}
            <button className="primary">
                {code.trim() ? 'Join room' : 'Share copy'}
            </button>
        </form>
    );
}
