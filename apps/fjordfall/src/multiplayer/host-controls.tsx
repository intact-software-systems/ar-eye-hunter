import { useState } from 'react';

import { Thumbnail } from '../rules/target-picker.tsx';
import { buildAreas } from './build-area.ts';
import {
    invitationLabel,
    roles,
    type Membership,
    type ObjectAccess
} from './host-permissions.ts';
import type { RoomSession } from './room-session.ts';

export function ReviewDrafts({ room }: { room: RoomSession; }) {
    return room.reviews.pending.map((submission) => {
        const { original, item, sender } = submission;
        return (
            <fieldset key={sender} data-workshop-review tabIndex={-1}>
                <legend>Guest {sender.slice(-6)} · {item.name}</legend>
                <div className="review-pair">
                    <span>
                        Original<Thumbnail fit item={original} />
                    </span>
                    <span>
                        Draft<Thumbnail fit item={item} />
                    </span>
                </div>
                <p>
                    Parts {original.parts?.length ?? 0} → {item.parts?.length ?? 0} · Depth {original.sketch.depth} →
                    {' '}
                    {item.sketch.depth} · Rules {original.rules.length} → {item.rules.length}
                </p>
                <button className="primary" onClick={() => room.reviews.decide(submission, true)}>
                    Approve changes
                </button>
                <button onClick={() => room.reviews.decide(submission, false)}>Return draft</button>
            </fieldset>
        );
    });
}

export function HostControls({ room }: { room: RoomSession; }) {
    const { access } = room;
    const [, update] = useState(0);
    const refresh = () => update((n) => n + 1);
    return (
        <details>
            <summary>Host controls · {access.members.size}/{access.capacity}</summary>
            <p>You are the owner. New guests join with {invitationLabel(access.invitation)}.</p>
            <small>
                Invite a trusted builder to Edit creation → Parts → Offer a copy. You review each new part before it
                joins the room.
            </small>
            <label>
                Review workshop changes<input
                    type="checkbox"
                    checked={room.reviews.required}
                    onChange={(event) => {
                        room.reviews.required = event.target.checked;
                        refresh();
                    }}
                />
            </label>
            <small>
                You have one minute to review a guest’s Apply changes request. Drawing and placement stay live.
            </small>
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
            <GuestControls room={room} refresh={refresh} />
            <ObjectLocks room={room} refresh={refresh} />
        </details>
    );
}

interface PermissionProps {
    readonly room: RoomSession;
    refresh(): void;
}

function GuestControls({ room, refresh }: PermissionProps) {
    const { access } = room;
    const guests = [...access.members].filter(([id]) => id !== access.director);
    return guests.map(([id, member], index) => {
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
                <GuestRole
                    role={member.role}
                    canPossess={(role) => access.possessionAllowed(id, role)}
                    change={change}
                />
                <GuestArea
                    room={room}
                    refresh={refresh}
                    id={id}
                    disabled={member.role === 'Spectator' || member.role === 'Player'}
                />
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
                        Can draw, reshape and paint existing creations. Builders place objects and change rules or
                        terrain.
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
    });
}

interface GuestRoleProps {
    readonly role: Membership['role'] | 'Owner';
    canPossess(role: Membership['role']): boolean;
    change(patch: Partial<Membership>): void;
}

function GuestRole({ role, canPossess, change }: GuestRoleProps) {
    return (
        <label>
            Role<select
                value={role}
                onChange={(event) => {
                    const selected = roles.find((role) => role === event.target.value);
                    if (selected) {
                        change({ role: selected });
                    }
                }}
            >
                {roles.map((role) => (
                    <option key={role} value={role}>
                        {role} · {canPossess(role) ? 'drive and carry' : 'no driving or carrying'}
                    </option>
                ))}
            </select>
        </label>
    );
}

interface GuestAreaProps extends PermissionProps {
    readonly id: string;
    readonly disabled: boolean;
}

function GuestArea({ room, refresh, id, disabled }: GuestAreaProps) {
    const { access } = room;
    return (
        <>
            <label>
                Build area<select
                    value={access.area(id)}
                    disabled={disabled}
                    onChange={(event) => {
                        const area = buildAreas.find((area) => area === event.target.value);
                        if (area) {
                            access.setArea(id, area);
                            refresh();
                        }
                    }}
                >
                    {buildAreas.map((area) => <option key={area}>{area}</option>)}
                </select>
            </label>
            {access.area(id) !== 'Anywhere' && (
                <small>
                    West covers negative X, east positive X. Near spawn extends 12 units in each direction. The whole
                    creation must fit. World settings stay locked.
                </small>
            )}
        </>
    );
}

function ObjectLocks({ room, refresh }: PermissionProps) {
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
