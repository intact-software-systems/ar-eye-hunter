import { MessageCircle, X } from 'lucide-react';
import { useRef } from 'react';

import { GRID_SIZE } from '../drawing/extrusion.ts';
import type { Navigation } from '../play/exploration-map.ts';
import { annotations, reactions } from './channels/room-protocol.ts';
import type { RoomSession } from './room-session.ts';
import './quick-messages.css';

const icons = ['👋', '★', '♥', '✓', '?', '⚒'];
export function QuickMessages({ room, drawing = false }: { room: RoomSession; drawing?: boolean; }) {
    const dialog = useRef<HTMLDialogElement>(null);
    return (
        <>
            <button
                className="quick-open"
                aria-label="Quick messages"
                title="Quick messages"
                onClick={() => dialog.current?.showModal()}
            >
                <MessageCircle />
            </button>
            <dialog className="quick-dialog" ref={dialog} aria-label="Quick messages">
                <div className="row">
                    <h2>Quick messages</h2>
                    <button aria-label="Close messages" onClick={() => dialog.current?.close()}>
                        <X />
                    </button>
                </div>
                <div className="quick-grid">
                    {reactions.map((phrase, index) => (
                        <button
                            key={phrase}
                            onClick={() => {
                                dialog.current?.close();
                                room.signals.send(room.round, phrase);
                            }}
                        >
                            <span aria-hidden="true">{icons[index]}</span>
                            {phrase}
                        </button>
                    ))}
                </div>
                {room.play && (
                    <button
                        onClick={() => {
                            dialog.current?.close();
                            room.signals.send(room.round, 'Meet here');
                        }}
                    >
                        Meet here
                    </button>
                )}
                {drawing && (
                    <>
                        <strong>Mark the drawing</strong>
                        <small>Choose a message, then tap a square. The marker lasts 12 seconds.</small>
                        <div className="quick-grid">
                            {annotations.map((phrase) => (
                                <button
                                    key={phrase}
                                    onClick={() => {
                                        dialog.current?.close();
                                        room.signals.mark(phrase);
                                    }}
                                >
                                    {phrase}
                                </button>
                            ))}
                        </div>
                    </>
                )}
            </dialog>
        </>
    );
}

export function RoomNote(
    { room, drawing, navigation }: { room: RoomSession; drawing?: boolean; navigation?: Navigation; }
) {
    const { latest, marking } = room.signals;
    if (drawing && marking) {
        return (
            <div className="room-note">
                <span role="status">
                    {marking} · Tap a square or use arrows and Enter ({room.signals.markerCell % GRID_SIZE + 1},{' '}
                    {Math.floor(room.signals.markerCell / GRID_SIZE) + 1})
                </span>
                <button aria-label="Cancel marker" onClick={() => room.signals.mark()}>
                    <X />
                </button>
            </div>
        );
    }
    if (!latest) {
        return null;
    }
    const name = latest.sender === room.access.director ? 'Owner' : 'Guest ' + latest.sender.slice(-6);
    const { phrase, cell } = latest;
    return (
        <div className="room-note" role="status" aria-label="Room message">
            <span>
                {name} · {phrase} {phrase === 'Meet here' ? null : cell < 0
                    ? icons[reactions.findIndex((value) => value === phrase)]
                    : ' · Draw (' + (cell % GRID_SIZE + 1) + ', ' + (Math.floor(cell / GRID_SIZE) + 1) + ')'}
            </span>
            {navigation && latest.phrase === 'Meet here' && (
                <button
                    className="meeting-route"
                    onClick={() => {
                        navigation.target = { ...latest.point, name: 'Meeting point' };
                        room.signals.dismiss();
                    }}
                >
                    Show directions
                </button>
            )}
            <button aria-label="Dismiss message" onClick={() => room.signals.dismiss()}>
                <X />
            </button>
        </div>
    );
}
