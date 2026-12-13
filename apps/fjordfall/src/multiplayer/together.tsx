import { Users } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Studio } from '../world/studio.ts';
import { RoomSession } from './room-session.ts';

export function Together({ studio, expanded = false }: { expanded?: boolean; studio: Studio; }) {
    const [open, setOpen] = useState(expanded);
    const [code, setCode] = useState('');
    function connect(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void studio.join((world) =>
            RoomSession.open({
                username: String(form.get('username')).trim(),
                password: String(form.get('password')),
                capacity: Number(form.get('capacity') ?? 4),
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
                Invite up to 15 friends. New members start as builders. Hosts can change their roles. Keep the host
                online. Export before leaving to save changes.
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
            {!code && (
                <label>
                    Room capacity<input type="number" required name="capacity" defaultValue={4} min={2} max={16} />
                </label>
            )}
            <button className="primary">
                {code.trim() ? 'Join room' : 'Share copy'}
            </button>
        </form>
    );
}
