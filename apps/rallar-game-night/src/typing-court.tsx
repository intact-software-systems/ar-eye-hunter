import { beaconCourses, beaconDescription, courseNames } from '../../rallar-party/public-description.ts';
import { browserBeaconLanguage } from '../../rallar-party/src/beacon-catalogue.ts';
import { activityNames, isTypingCourt } from '../night-activities.ts';

const text = {
    en: {
        legend: 'one course for the evening',
        course: 'Course',
        seats: '2–6 racers. Take a seat and open the race in Party.'
    },
    nb: {
        legend: 'én løype for hele kvelden',
        course: 'Løype',
        seats: '2–6 deltakere. Ta plass og åpne løpet i Party.'
    },
    ja: {
        legend: '今夜のコースを1つ選んでください',
        course: 'コース',
        seats: '2〜6人で遊べます。着席して Party でレースを開いてください。'
    }
};

export function typingDestination(activity: string | undefined, capacity: number) {
    if (!isTypingCourt(activity, capacity)) {
        return undefined;
    }
    const language = browserBeaconLanguage();
    return {
        name: activityNames[activity],
        app: 'Party',
        language,
        minimumPlayers: beaconDescription.minimumPlayers,
        resultReady: 'the race in Party is finished and the pages of more than half of its racers confirmed the result',
        description: text[language].seats
    };
}

export function TypingCourtFields() {
    const language = browserBeaconLanguage();
    const labels = text[language];
    return (
        <fieldset lang={language} className="typing-court">
            <legend>Beacon Dash · {labels.legend}</legend>
            <label>
                {labels.course}
                <select name="course">
                    {beaconCourses.map((course) => <option value={course} key={course}>{courseNames[course]}</option>)}
                </select>
            </label>
        </fieldset>
    );
}
