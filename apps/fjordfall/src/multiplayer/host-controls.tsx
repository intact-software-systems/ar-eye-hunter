import { useState } from 'react';
import { buildAreas, type BuildArea } from './build-area.ts';
import { roles, type Membership, type ObjectAccess } from './host-permissions.ts';
import type { RoomSession } from './room-session.ts';

export function HostControls({ room }: { room: RoomSession; }) {
    const { access } = room;
    const [, update] = useState(0);
    const refresh = () => update((n) => n + 1);
    const guests = [...access.members].filter(([id]) => id !== access.director);
    return (
        <details>
            <summary>Host controls · {access.members.size}/{access.capacity}</summary>
            <p>You are the owner. New guests join with {access.invitation}.</p>
            <label>
                Allow late joins<input
                    type="checkbox"
                    checked={access.lateJoin}
                    onChange={() => {
                        access.lateJoin = !access.lateJoin;
                        refresh();
                    }}
                />
            </label>
            <label>
                Lock editing<input
                    type="checkbox"
                    checked={access.locked}
                    onChange={() => {
                        access.locked = !access.locked;
                        refresh();
                    }}
                />
            </label>
            {guests.map(([id, member], index) => {
                function change(patch: Partial<Membership>) {
                    if (member.role === 'Owner') {
                        return;
                    }
                    access.assign(id, { role: member.role, team: member.team, ...patch });
                    refresh();
                }
                return (
                    <fieldset key={id}>
                        <legend>Guest {index + 1} · {id.slice(-6)}</legend>
                        <label>
                            Role<select
                                value={member.role}
                                onChange={(e) => change({ role: e.target.value as Membership['role'] })}
                            >
                                {roles.map((role) => <option key={role}>{role}</option>)}
                            </select>
                        </label>
                        <label>
                            Build area<select
                                value={access.area(id)}
                                disabled={member.role === 'Spectator' || member.role === 'Player'}
                                onChange={(event) => {
                                    access.setArea(id, event.target.value as BuildArea);
                                    refresh();
                                }}
                            >
                                {buildAreas.map((area) => <option key={area}>{area}</option>)}
                            </select>
                        </label>
                        {access.area(id) !== 'Anywhere' && (
                            <small>
                                West covers negative X, east positive X. Near spawn extends 12 units in each direction.
                                The whole creation must fit. World settings stay locked.
                            </small>
                        )}
                        <label>
                            Can drive and carry<input
                                type="checkbox"
                                disabled={member.role === 'Spectator'}
                                checked={access.possessionAllowed(id)}
                                onChange={(event) => {
                                    access.allowPossession(id, event.target.checked);
                                    refresh();
                                }}
                            />
                        </label>
                        {member.role === 'Designer' && (
                            <small>
                                Can draw, reshape and paint existing creations. Builders place objects and change rules
                                or terrain.
                            </small>
                        )}
                        <label>
                            Team<input
                                maxLength={32}
                                value={member.team}
                                onChange={(e) => change({ team: e.target.value })}
                            />
                        </label>
                    </fieldset>
                );
            })}
            <ObjectLocks room={room} refresh={refresh} />
        </details>
    );
}

function ObjectLocks({ room, refresh }: { room: RoomSession; refresh(): void; }) {
    const { access } = room;
    const guests = [...access.members].filter(([id]) => id !== access.director);
    return room.head.world.objects.map((item) => {
        const lock = access.locks.get(item.id) ?? { owner: '', team: '', drive: true, carry: true };
        function change(patch: Partial<ObjectAccess>) {
            access.lock(item.id, { ...lock, ...patch });
            refresh();
        }
        return (
            <fieldset key={item.id}>
                <legend>{item.name}</legend>
                <label>
                    Owner<select value={lock.owner} onChange={(e) => change({ owner: e.target.value })}>
                        <option value="">Everyone</option>
                        <option value={access.director}>Host</option>
                        {lock.owner && lock.owner !== access.director && !guests.some(([, member]) =>
                            member.principalId === lock.owner
                        ) && <option value={lock.owner}>Away guest</option>}
                        {guests.map(([id, member], index) => (
                            <option key={id} value={member.principalId}>
                                Guest {index + 1} · {id.slice(-6)}
                            </option>
                        ))}
                    </select>
                </label>
                <label>
                    Team<input
                        maxLength={32}
                        placeholder="Any team"
                        value={lock.team}
                        onChange={(e) =>
                            change({ team: e.target.value })}
                    />
                </label>
                <label>
                    Allow driving<input
                        type="checkbox"
                        checked={lock.drive}
                        onChange={() => change({ drive: !lock.drive })}
                    />
                </label>
                <label>
                    Allow carrying<input
                        type="checkbox"
                        checked={lock.carry}
                        onChange={() => change({ carry: !lock.carry })}
                    />
                </label>
            </fieldset>
        );
    });
}
