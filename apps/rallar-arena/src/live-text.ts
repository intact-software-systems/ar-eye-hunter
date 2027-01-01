export const liveText = {
    en: {
        matches: (title: string) => title + ' matches',
        live: (title: string) => 'Live ' + title,
        access: (title: string) =>
            'Sign in to the default ' + title +
            ' workspace to see matches shared by every player. The game checks your access again when you open it.',
        find: 'Find a public alias',
        waiting: 'Waiting for verified listings…',
        noAliases: 'No matching aliases.',
        empty: 'No public matches.',
        progress: 'In progress · No player seats',
        watch: (title: string) => 'Watch ' + title,
        unavailable: 'Watch unavailable',
        exhibition: (title: string) => 'Open ' + title + ' exhibition ↗',
        viewing: (index: number, count: number) =>
            'Exhibition ' + index + ' of ' + count + ' · Sign in with the game to view in a new tab.',
        previous: 'Previous',
        next: 'Next',
        close: 'Close'
    },
    nb: {
        matches: (title: string) => title + ' · Kamper',
        live: (title: string) => 'Direkte · ' + title,
        access: (title: string) =>
            'Logg inn på standardarbeidsområdet for ' + title +
            ' for å se kamper alle spillerne har delt. Spillet sjekker tilgangen på nytt når du åpner kampen.',
        find: 'Finn et offentlig alias',
        waiting: 'Venter på bekreftede kamper…',
        noAliases: 'Ingen treff på aliaset.',
        empty: 'Ingen offentlige kamper.',
        progress: 'Pågår · Ingen ledige spillerplasser',
        watch: (title: string) => 'Se på ' + title,
        unavailable: 'Kan ikke vises nå',
        exhibition: (title: string) => 'Åpne visning av ' + title + ' ↗',
        viewing: (index: number, count: number) =>
            'Visning ' + index + ' av ' + count + ' · Logg inn i spillet for å se i en ny fane.',
        previous: 'Forrige',
        next: 'Neste',
        close: 'Lukk'
    },
    ja: {
        matches: (title: string) => title + ' の試合',
        live: (title: string) => title + ' ライブ',
        access: (title: string) =>
            title +
            ' の既定のワークスペースにログインすると、参加者全員が公開に同意した試合が表示されます。試合を開くときにアクセス権が再確認されます。',
        find: '公開名を検索',
        waiting: '確認済みの試合を待っています…',
        noAliases: '該当する公開名はありません。',
        empty: '公開中の試合はありません。',
        progress: '進行中 · 参加できません',
        watch: (title: string) => title + ' を観戦する',
        unavailable: '現在は観戦できません',
        exhibition: (title: string) => title + ' の展示を開く ↗',
        viewing: (index: number, count: number) =>
            '展示 ' + index + ' / ' + count + ' · 新しいタブで見るにはゲームにログインしてください。',
        previous: '前へ',
        next: '次へ',
        close: '閉じる'
    }
};
