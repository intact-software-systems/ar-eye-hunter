import type { Either } from '@shared/resilience/Either.ts';

import { useEffect, useState } from 'react';

import type { Studio } from '../../world/studio.ts';
import type { LibraryVersion } from '../library-version.ts';
import type { CardNotice, LibraryActions } from './library-panel.tsx';

export type ChangeVersions = (
    work: Promise<Either<string, LibraryVersion[]>>
) => Promise<Either<string, LibraryVersion[]>>;

interface Versions {
    readonly versions: LibraryVersion[];
    readonly notice: string | CardNotice;
    readonly message: LibraryActions['message'];
    readonly busy: boolean;
    readonly fileSession: number;
    readonly change: ChangeVersions;
}

interface LoadedLibrary {
    readonly studio: Studio;
    readonly revision: number;
}

export function useVersions(studio: Studio, active: boolean): Versions {
    const [versions, setVersions] = useState<LibraryVersion[]>([]);
    const [notice, setNotice] = useState<string | CardNotice>('');
    function message(text: string, cardId?: string) {
        setNotice(cardId ? { cardId, text } : text);
    }
    const [fileSession, resetFiles] = useState(0);
    const [loaded, setLoaded] = useState<LoadedLibrary>();
    const [saving, setSaving] = useState(false);
    const revision = studio.files.libraryRevision;
    const ready = loaded?.studio === studio && loaded.revision === revision;
    useEffect(() => {
        if (!active) {
            resetFiles((session) => session + 1);
        }
    }, [active]);
    useEffect(() => {
        if (!active) {
            setLoaded(undefined);
            setNotice((notice) => typeof notice === 'string' ? notice : '');
            return;
        }
        if (saving || ready) {
            return;
        }
        let current = true;
        void studio.files.readVersions().then((result) => {
            if (current) {
                result.fold(message, setVersions);
                setLoaded({ studio, revision });
            }
        });
        return () => {
            current = false;
        };
    }, [studio, revision, active, saving, ready]);
    const change: ChangeVersions = async (work) => {
        setSaving(true);
        message('');
        const result = await work;
        if (result.right) {
            setVersions(result.right);
            // The result covers this write only. Reopening or a concurrent revision still needs a fresh read.
            setLoaded((previous) => previous && { studio, revision: revision + 1 });
        }
        setSaving(false);
        return result;
    };
    return { versions, notice, message, busy: saving || !ready, change, fileSession };
}
