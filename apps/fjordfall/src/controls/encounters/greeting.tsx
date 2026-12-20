import { Thumbnail } from '../../rules/target-picker.tsx';
import type { ProfileProps } from './companion-menu.tsx';
import { sharedGreeting } from './use-greeting.ts';
import { useIntroductions } from './use-introductions.ts';

interface GreetingProps {
    readonly state: ProfileProps['state'];
    readonly meeting: NonNullable<ReturnType<typeof useIntroductions>['meeting']>;
}

export function Greeting({ state, meeting }: GreetingProps) {
    const resident = state.world.objects.find((item) => item.id === meeting.resident.object);
    return (
        <div role="status" className="shared-greeting">
            {state.drawing && <Thumbnail fit item={state.drawing} />}
            <span>
                {meeting.exchange
                    ? (
                        <strong>
                            {meeting.exchange.resident ? 'Host' : 'Guest'} shows {meeting.exchange.trick.name} ·{' '}
                            {meeting.exchange.resident ? 'guest' : 'host'} answers
                        </strong>
                    )
                    : (
                        <>
                            {meeting.first ? 'First meeting' : 'Friends again'} ·{' '}
                            <strong>{sharedGreeting(meeting.guest, meeting.resident).label}</strong>
                        </>
                    )}
            </span>
            {resident && <Thumbnail fit item={resident} />}
        </div>
    );
}
