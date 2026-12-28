import {
    Hand,
    Heart,
    Sparkles
} from 'lucide-react';
import {
    useEffect,
    useRef,
    useState
} from 'react';

import { companionReaction, type Encounter } from '../../scene/companions/companion-reaction.ts';
import type { LifeReaction } from '../../scene/life-performance.ts';
import {
    favouriteInteraction,
    growthStage,
    interactWithCompanion,
    type CompanionBond,
    type CompanionChoice,
    type CompanionInteraction,
    type CompanionPersonality
} from '../../world/companion-choice.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { LifeStage } from '../tricks/trick-stage.tsx';

interface FriendProps {
    readonly startPlaying: boolean;
    readonly drawing: WorldObject;
    readonly bond: CompanionBond;
    readonly choice: CompanionChoice;
    readonly back: () => void;
    readonly busy: boolean;
    readonly level: number;
    readonly encounter: Encounter;
}

const greetings = {
    Curious: ['Look', 'looks around, then leans in to say hello.'],
    Playful: ['Bounce', 'bounces hello!'],
    Brave: ['Proud', 'stands tall and salutes you.'],
    Shy: ['Peek', 'peeks out to say a quiet hello.']
} as const;
const pets = {
    Curious: ['Proud', 'lifts up for another pat.'],
    Playful: ['Look', 'wiggles with delight!'],
    Brave: ['Bounce', 'jumps for joy!'],
    Shy: ['Look', 'leans closer for a gentle pat.']
} as const;
const places = {
    Waiting: 'Waiting for water',
    NoSpace: 'No space nearby',
    Home: 'Back home',
    Resident: 'A neighbour is nearby',
    Adventure: 'Off on an adventure',
    Visit: 'Exploring together'
};
const traits = {
    Curious: 'What can we find?',
    Playful: 'Let’s play!',
    Brave: 'I’ll go first!',
    Shy: 'Stay close to me.'
};

interface Response {
    readonly motion: LifeReaction;
    readonly text: string;
    readonly inviting?: boolean;
}

function respond(personality: CompanionPersonality, action: CompanionInteraction, name: string): Response {
    if (action === 'Play') {
        return { motion: 'Bounce', text: 'High five! ' + name + ' taps your hand.' };
    }
    const [motion, words] = action === 'Pet' ? pets[personality] : greetings[personality];
    return { motion, text: name + ' ' + words };
}

function PersonalityPicker(
    { value, choose, busy }: {
        readonly value: CompanionPersonality;
        readonly choose: (trait: CompanionPersonality) => void;
        readonly busy: boolean;
    }
) {
    return (
        <div className="friend-traits" role="group" aria-label="Choose personality">
            {(['Curious', 'Playful', 'Brave', 'Shy'] as const).map((trait) => (
                <button
                    key={trait}
                    disabled={busy}
                    aria-pressed={value === trait}
                    onClick={() => choose(trait)}
                >
                    {trait}
                </button>
            ))}
        </div>
    );
}

interface InteractionProps {
    readonly busy: boolean;
    readonly interact: (action: CompanionInteraction) => void;
    readonly inviting: boolean;
    readonly invite: () => void;
}

function Interactions({ busy, interact, invite, inviting }: InteractionProps) {
    const play = useRef<HTMLButtonElement>(null);
    const returnFocus = useRef(false);
    useEffect(() => {
        if (inviting) {
            returnFocus.current = true;
        }
        else if (!busy && returnFocus.current) {
            returnFocus.current = false;
            if (document.activeElement === document.body) {
                play.current?.focus();
            }
        }
    }, [busy, inviting]);
    return (
        <div className="companion-tools">
            <button disabled={busy} onClick={() => interact('Greet')}>
                <Hand />Greet
            </button>
            <button disabled={busy} onClick={() => interact('Pet')}>
                <Heart />Pet
            </button>
            <button ref={play} disabled={busy} onClick={invite}>
                <Sparkles />Play
            </button>
        </div>
    );
}

function RetrySaving({ choice, bond, busy }: Pick<FriendProps, 'choice' | 'bond' | 'busy'>) {
    return (
        <div role="alert">
            Changes last for this session only.<button disabled={busy} onClick={() => void choice.choose(bond)}>
                Retry saving
            </button>
        </div>
    );
}

function holdPose() {}

function invitation(personality: CompanionPersonality, name: string): Response {
    return { motion: greetings[personality][0], text: name + ' wants a high five!', inviting: true };
}

function useFriendship(props: FriendProps) {
    const { drawing, bond, choice, startPlaying } = props;
    const personality = bond.personality ?? 'Curious';
    const [response, show] = useState<Response | undefined>(() =>
        startPlaying ? invitation(personality, drawing.name) : undefined
    );
    const [replay, restart] = useState(0);
    function choose(trait: CompanionPersonality) {
        show(undefined);
        restart((value) => value + 1);
        if (trait !== personality) {
            void choice.choose({ ...bond, personality: trait });
        }
    }
    function interact(action: CompanionInteraction) {
        restart((value) => value + 1);
        show(respond(personality, action, drawing.name));
        void choice.choose(interactWithCompanion(bond, action));
    }
    function invite() {
        restart((value) => value + 1);
        show(invitation(personality, drawing.name));
    }
    return { response, replay, choose, invite, interact };
}

export function CompanionFriend(props: FriendProps) {
    const { drawing, back, choice, bond, level, encounter, busy, startPlaying } = props;
    const { response, replay, choose, invite, interact } = useFriendship(props);
    const personality = bond.personality ?? 'Curious';
    const favourite = favouriteInteraction(bond);
    const [reduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    return (
        <>
            <div className="row">
                <strong>{drawing.name}</strong>
                <button autoFocus={!startPlaying} onClick={back}>Back</button>
            </div>
            <div className="friend-stage">
                <LifeStage
                    drawing={drawing}
                    level={level}
                    reduced={reduced}
                    replay={replay}
                    reaction={response?.motion ?? companionReaction(personality, encounter)}
                    onFinish={holdPose}
                />
                {response?.inviting && (
                    <button
                        autoFocus
                        className="primary"
                        disabled={busy}
                        onClick={() => interact('Play')}
                    >
                        <Hand />High five
                    </button>
                )}
            </div>
            <p role="status">{response?.text ?? (places[encounter] + ' · ' + traits[personality])}</p>
            <PersonalityPicker value={personality} choose={choose} busy={busy} />
            <Interactions inviting={!!response?.inviting} busy={busy} interact={interact} invite={invite} />
            <small>{favourite ? 'Favourite · ' + favourite : 'Try a greeting, a pet or a game.'}</small>
            <GrowthControl bond={bond} choice={choice} busy={busy} />
            {choice.snapshot().temporary && <RetrySaving choice={choice} bond={bond} busy={busy} />}
        </>
    );
}

function GrowthControl({ bond, choice, busy }: Pick<FriendProps, 'bond' | 'choice' | 'busy'>) {
    const stage = growthStage(bond);
    const counts = bond.affection;
    const missing = [!counts?.Greet && 'Greet', !counts?.Pet && 'Pet', !counts?.Play && 'High five'].filter(Boolean);
    return (
        <div role="group" aria-label="Creature growth" className="growth-control">
            <small aria-live="polite">
                {stage
                    ? stage === 'Bloom' ? 'Bloom · In full flower!' : stage + ' · Try ' + missing.join(', ')
                    : 'Grow a flower as you play.'}
            </small>
            <button disabled={busy} onClick={() => void choice.choose({ ...bond, growing: !bond.growing })}>
                {stage ? 'Show original' : 'Grow together'}
            </button>
        </div>
    );
}
