import { beaconDescription } from '../public-description.ts';

export const languages = { en: 'English', nb: 'Norsk bokmål', ja: '日本語' };
export type BeaconLanguage = keyof typeof languages;

export function isBeaconLanguage(value: string): value is BeaconLanguage {
    return Object.hasOwn(languages, value);
}

export function browserBeaconLanguage(): BeaconLanguage {
    for (const tag of navigator.languages) {
        const language = tag.split('-')[0];
        if (language === 'no') {
            return 'nb';
        }
        if (isBeaconLanguage(language)) {
            return language;
        }
    }
    return 'en';
}

export const beaconCards = {
    en: {
        category: 'Typing · 2–6 players',
        description: beaconDescription.objective,
        action: 'Open Beacon Dash'
    },
    nb: {
        category: 'Skrivekonkurranse · 2–6 spillere',
        description: 'Lys opp kysten ved å skrive ord på engelsk, norsk eller japansk.',
        action: 'Åpne Beacon Dash'
    },
    ja: {
        category: 'タイピング · 2〜6人',
        description: '英語、ノルウェー語、日本語のいずれかで単語を入力し、海岸を照らそう。',
        action: 'Beacon Dash を開く'
    }
};
