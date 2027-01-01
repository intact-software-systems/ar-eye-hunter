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
        ready: 'Keyboard ready',
        notReady: 'Not ready',
        waiting: 'Waiting for the host',
        start: 'Start race',
        next: 'Next heat',
        again: 'Play again',
        rematch: 'Start rematch',
        wait: 'Waiting for the next race',
        late: 'This race has started. Return to Game Night to join another race.',
        leaders: 'Leaders',
        watching: 'Watching',
        heat: 'Heat',
        points: 'Points',
        confirmed: 'Confirmed',
        pending: 'Pending',
        final: 'Final standings',
        full: 'Queue full. Waiting for the connection…',
        lost: 'Unconfirmed words at cutoff',
        closing: 'Time up. Checking scores…',
        sync: 'Synchronizing…',
        court: 'Game Night · 2–6 players',
        completed: 'Windows lit',
        you: 'You',
        win: 'Winners',
        prepare: 'Get ready'
    },
    nb: {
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
        ready: 'Tastaturet er klart',
        notReady: 'Ikke klar',
        waiting: 'Venter på verten',
        start: 'Start løpet',
        next: 'Neste runde',
        again: 'Spill igjen',
        rematch: 'Start omkamp',
        wait: 'Venter på neste løp',
        late: 'Løpet har startet. Gå tilbake til Game Night for å bli med i et annet løp.',
        leaders: 'I ledelsen',
        watching: 'Tilskuer',
        heat: 'Runde',
        points: 'Poeng',
        confirmed: 'Bekreftet',
        pending: 'Venter',
        final: 'Sluttresultat',
        full: 'Køen er full. Venter på tilkobling…',
        lost: 'Ubekreftede ord ved rundeslutt',
        closing: 'Tiden er ute. Sjekker poeng…',
        sync: 'Synkroniserer…',
        court: 'Game Night · 2–6 spillere',
        completed: 'Opplyste vinduer',
        you: 'Du',
        win: 'Vinnere',
        prepare: 'Gjør deg klar'
    },
    ja: {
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
        ready: 'キーボード準備完了',
        notReady: '準備中',
        waiting: '主催者を待っています',
        start: 'レース開始',
        next: '次のラウンド',
        again: 'もう一度遊ぶ',
        rematch: '再戦開始',
        wait: '次のレースを待っています',
        late: 'レースはすでに始まりました。Game Night に戻って次のレースに参加してください。',
        leaders: '現在の首位',
        watching: '観戦中',
        heat: 'ラウンド',
        points: '得点',
        confirmed: '確認済み',
        pending: '確認中',
        final: '最終順位',
        full: '送信待ちです。接続を確認しています…',
        lost: '終了時に未確認の単語数',
        closing: '終了。集計中…',
        sync: '同期中…',
        court: 'Game Night · 2〜6人',
        completed: '灯った窓',
        you: 'あなた',
        win: '優勝',
        prepare: 'まもなく開始'
    }
};
