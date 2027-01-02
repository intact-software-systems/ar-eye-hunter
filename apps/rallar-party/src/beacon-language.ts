import { useEffect, useState } from 'react';

import { createRallarDataFacade, type RallarDataStore } from '@shared-web/browser/rallar-data.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';

import { browserBeaconLanguage, isBeaconLanguage } from './beacon-catalogue.ts';

export function useBeaconLanguage() {
    const [language, setLanguage] = useState(browserBeaconLanguage);
    const [store, setStore] = useState<RallarDataStore<string>>();
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        const data = createRallarDataFacade({ manager: new RepositoryManager(), resolveScopeKey: (key) => key });
        const scope = 'rallar-party';
        const lifetime = new AbortController();
        async function open() {
            const preferences = await data.open<string>('language', {
                scope,
                sync: false,
                durability: 'write-through',
                hydrate: 'eager'
            });
            if (!lifetime.signal.aborted) {
                const saved = preferences.read('interface');
                if (saved && isBeaconLanguage(saved)) {
                    setLanguage(saved);
                }
                setStore(preferences);
            }
        }
        void open().catch(() => setFailed(true));
        return () => {
            lifetime.abort();
            void data.closeScope(scope);
        };
    }, []);
    function choose(value: string) {
        if (isBeaconLanguage(value)) {
            setLanguage(value);
            void store?.set('interface', value).catch(() => setFailed(true));
        }
    }
    return { language, choose, failed, loading: !store && !failed };
}

export const beaconText = {
    en: {
        players: 'Players here',
        needPlayers: 'Waiting for at least two players.',
        anyoneStarts: 'Anyone here can start. Whoever comes later can only watch this race.',
        opening: 'Starting the race…',
        startFailed: 'The race did not start. Try again.',
        missing: 'Score missing',
        noScore: 'No score',
        reporting: 'Saving the result…',
        reportMissing:
            'Waiting for more pages. The result counts once more than half of the racers’ pages confirmed it.',
        absent: 'Not here now',
        confirmAgain:
            'Whoever left before their page confirmed the result can open this game again from Game Night. The page then confirms it.',
        agreed: 'The result counts. More than half of the racers’ pages confirmed it.',
        disputed: 'The racers’ pages have different results, so this race has none.',
        language: 'Language',
        course: 'Course',
        host: 'Host Beacon Dash',
        join: 'Join game',
        watch: 'Watch',
        invitation: 'Private invitation',
        invalid: 'Invalid link. Open the full invitation again.',
        storage: 'Language could not be saved.',
        private: 'Private game · 2–6 players',
        objective: 'Light the coast together. Type each word to light a window. Every third window sends a beam.',
        rules:
            'Five 20-second heats. Each complete word scores one point per character in its standard spelling. In rōmaji, shima and sima both score 5 points. Highest total wins. Ties share the win.',
        start: 'Start race',
        next: 'Next heat',
        again: 'Play again',
        wait: 'This race has started. You can play in the next one.',
        late: 'This race has started. Return to Game Night to join another race.',
        leaders: 'Leaders',
        watching: 'Watching',
        heat: 'Heat',
        points: 'Points',
        final: 'Final standings',
        closing: 'Time up. Checking scores…',
        sync: 'Synchronizing…',
        court: 'Game Night · 2–6 players',
        completed: 'Windows lit',
        you: 'You',
        win: 'Winners',
        prepare: 'Get ready'
    },
    nb: {
        players: 'Spillere her',
        needPlayers: 'Venter på minst to spillere.',
        anyoneStarts: 'Alle her kan starte. De som kommer senere, kan bare se på dette løpet.',
        opening: 'Starter løpet…',
        startFailed: 'Løpet startet ikke. Prøv igjen.',
        missing: 'Mangler poeng fra',
        noScore: 'Ingen poeng',
        reporting: 'Lagrer resultatet…',
        reportMissing:
            'Venter på flere sider. Resultatet teller når sidene til mer enn halvparten av spillerne har bekreftet det.',
        absent: 'Ikke her nå',
        confirmAgain:
            'Den som gikk før siden bekreftet resultatet, kan åpne spillet på nytt fra Game Night. Da bekrefter siden det.',
        agreed: 'Resultatet teller. Sidene til mer enn halvparten av spillerne bekreftet det.',
        disputed: 'Spillernes sider har ulike resultater, så løpet får ikke noe resultat.',
        language: 'Språk',
        course: 'Løype',
        host: 'Start Beacon Dash',
        join: 'Bli med',
        watch: 'Se på',
        invitation: 'Privat invitasjon',
        invalid: 'Ugyldig lenke. Åpne hele invitasjonen på nytt.',
        storage: 'Kunne ikke lagre språket.',
        private: 'Privat spill · 2–6 spillere',
        objective: 'Lys opp kysten sammen. Hvert ord tenner et vindu. Hvert tredje vindu sender ut en lysstråle.',
        rules:
            'Fem runder på 20 sekunder. Hvert fullførte ord gir ett poeng per tegn i standardstavemåten. I rōmaji gir både shima og sima 5 poeng. Flest poeng vinner. Ved lik poengsum deles seieren.',
        start: 'Start løpet',
        next: 'Neste runde',
        again: 'Spill igjen',
        wait: 'Løpet har startet. Du kan være med i det neste.',
        late: 'Løpet har startet. Gå tilbake til Game Night for å bli med i et annet løp.',
        leaders: 'I ledelsen',
        watching: 'Tilskuer',
        heat: 'Runde',
        points: 'Poeng',
        final: 'Sluttresultat',
        closing: 'Tiden er ute. Sjekker poeng…',
        sync: 'Synkroniserer…',
        court: 'Game Night · 2–6 spillere',
        completed: 'Opplyste vinduer',
        you: 'Du',
        win: 'Vinnere',
        prepare: 'Gjør deg klar'
    },
    ja: {
        players: '参加者',
        needPlayers: '2人以上の参加を待っています。',
        anyoneStarts: 'ここにいる人なら誰でも開始できます。あとから来た人は、このレースを観戦できます。',
        opening: 'レースを開始中…',
        startFailed: 'レースを開始できませんでした。もう一度お試しください。',
        missing: '得点が未着',
        noScore: '得点なし',
        reporting: '結果を保存中…',
        reportMissing:
            'ほかのページの確認を待っています。参加者の半数を超えるページが確認すると、結果が有効になります。',
        absent: '現在ここにいない人',
        confirmAgain:
            '結果の確認前に離れた人は、Game Night からこのゲームをもう一度開けます。開くと、そのページが結果を確認します。',
        agreed: '結果が有効になりました。半数を超える参加者のページが確認しました。',
        disputed: 'ページごとに結果が異なるため、このレースは無効です。',
        language: '言語',
        course: 'コース',
        host: 'Beacon Dash を主催',
        join: '参加する',
        watch: '観戦する',
        invitation: '招待リンク',
        invalid: 'リンクが無効です。招待リンク全体をもう一度開いてください。',
        storage: '言語を保存できませんでした。',
        private: '招待制 · 2〜6人',
        objective: 'みんなで海岸を照らそう。単語を打つと窓に明かりが灯り、3つごとに光が海を照らします。',
        rules:
            '各20秒で全5ラウンド。単語を打ち終えると、標準のつづりの文字数が得点になります。ローマ字では shima も sima も5点です。合計点が最も高い人が優勝。同点なら同時優勝です。',
        start: 'レース開始',
        next: '次のラウンド',
        again: 'もう一度遊ぶ',
        wait: 'レースはすでに始まりました。次のレースから参加できます。',
        late: 'レースはすでに始まりました。Game Night に戻って次のレースに参加してください。',
        leaders: '現在の首位',
        watching: '観戦中',
        heat: 'ラウンド',
        points: '得点',
        final: '最終順位',
        closing: '終了。集計中…',
        sync: '同期中…',
        court: 'Game Night · 2〜6人',
        completed: '灯った窓',
        you: 'あなた',
        win: '優勝',
        prepare: 'まもなく開始'
    }
};
