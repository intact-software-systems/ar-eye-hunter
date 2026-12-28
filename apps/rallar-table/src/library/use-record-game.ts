import { createContext, useContext, useEffect, useState } from 'react';
import type { GameTableProps } from '../game-table.tsx';
import { recordPlay, type SavedSetup } from './library-preferences.ts';
import { library, libraryOwner } from './library-store.ts';

export const ComputerSetup = createContext<SavedSetup | undefined>(undefined);

export function useRecordGame({ gameId, seat, players, match }: GameTableProps) {
    const setup = useContext(ComputerSetup);
    const level = setup?.level ?? 'Medium';
    const [owner] = useState(() => setup?.owner ?? libraryOwner());
    const count = players.length;
    const played = match.history.length > 0;
    useEffect(() => {
        if (!played) {
            return;
        }
        void library.read(owner).then((current) =>
            library.save(owner, recordPlay(current, { id: gameId, seat, count, level }))
        );
    }, [owner, match.id, gameId, played, seat, count, level]);
}
