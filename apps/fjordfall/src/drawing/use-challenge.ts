import { rallar } from '@shared-web/browser/rallar.ts';
import { useEffect, useRef, useState } from 'react';
import type { RoomSession } from '../multiplayer/room-session.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { StudioView } from '../world/studio-view.ts';
import { achieved, type Adventure } from './adventures.ts';
import { challengeCreation, challenges } from './starters.ts';

async function progress(keys: readonly string[]) {
    const store = await rallar.data.open<boolean>('learning', {
        dbName: 'fjordfall-learning',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
    try {
        for (const key of keys) {
            await store.set(key, true);
        }
        return (await store.getEntries()).filter(([, done]) => done).map(([name]) => name);
    }
    finally {
        await store.close();
    }
}

interface ChallengeTask {
    challenge: typeof challenges[number];
    world: string;
    creation?: string;
}
interface Practice {
    readonly world: string;
    readonly entry: Adventure;
    readonly hidden?: boolean;
}

function hasCreation(world: FjordWorld, task: ChallengeTask) {
    return world.id === task.world &&
        world.objects.some((item) =>
            item.id === task.creation && item.abilities?.enabled.includes(task.challenge.ability)
        );
}

export function useChallenge(view: StudioView, room?: RoomSession) {
    const solo = !room;
    const [practice, guide] = useState<Practice>();
    const [task, begin] = useState<ChallengeTask>();
    const [completed, setCompleted] = useState<string[]>([]);
    const [warning, warn] = useState('');
    const waiting = useRef(new Map<string, ChallengeTask | Practice>());
    const loaded = useRef(false);
    const { world, worlds, status } = view;
    const hosting = room?.host && practice?.entry.name === 'Collaboration';
    const adventure = (solo || hosting) && practice?.world === world.id ? practice.entry : undefined;
    const [sharedProject, built] = useState<string>();
    const session = hosting && adventure ? room.play : undefined;
    useEffect(() => {
        if (!session) {
            return;
        }
        let active = true;
        void session.builtTogether.then(() => {
            if (active) {
                built(world.id);
            }
        });
        return () => {
            active = false;
        };
    }, [session, world.id]);
    const finished = adventure?.name === 'Collaboration'
        ? sharedProject === world.id
        : adventure && achieved(adventure.name, world);
    const learned = adventure && finished && completed.includes(adventure.name);
    const challenge = solo && task?.world === world.id ? task.challenge : undefined;
    const creation = challengeCreation(task?.creation, view);
    useEffect(() => {
        if (task && challenge && creation !== task.creation) {
            begin({ ...task, creation });
        }
    }, [task, challenge, creation, begin]);
    const placed = !!(task && challenge && hasCreation(world, task));
    const done = placed && challenge && completed.includes(challenge.name);
    useEffect(() => {
        if (placed && task?.creation && !done) {
            waiting.current.set(task.creation, task);
        }
        if (practice && finished && !learned && practice.entry.name !== 'Collaboration') {
            waiting.current.set(practice.world, practice);
        }
    }, [task, placed, done, practice, finished, learned]);
    useEffect(() => {
        const keys = new Set<string>();
        if (sharedProject && !completed.includes('Collaboration')) {
            keys.add('Collaboration');
        }
        // Dismissing a hint or entering Play must not discard credit waiting on the world save.
        if (solo && status === 'Saved') {
            for (const [id, candidate] of waiting.current) {
                const saved = worlds.find((slot) => slot.id === candidate.world);
                if (
                    saved &&
                    ('entry' in candidate ? achieved(candidate.entry.name, saved) : hasCreation(saved, candidate))
                ) {
                    keys.add('entry' in candidate ? candidate.entry.name : candidate.challenge.name);
                    waiting.current.delete(id);
                }
                else if (candidate.world === world.id && worlds.includes(world)) {
                    // The placement was undone before the final save.
                    waiting.current.delete(id);
                }
            }
        }
        if (loaded.current && !keys.size) {
            return;
        }
        loaded.current = true;
        void progress([...keys]).then((names) => {
            setCompleted((previous) => [...new Set([...previous, ...names])]);
        }).catch(() => {
            warn('Progress is unavailable on this device. You can still practise.');
        });
    }, [world, worlds, status, solo, practice, finished, learned, sharedProject, completed]);
    function hideAdventure() {
        if (practice) {
            guide({ ...practice, hidden: true });
        }
    }
    return {
        begin,
        challenge,
        placed,
        done,
        completed,
        warning,
        adventure: practice?.hidden ? undefined : adventure,
        guide,
        learned,
        hideAdventure
    };
}
