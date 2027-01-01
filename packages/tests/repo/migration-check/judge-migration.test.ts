import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { judgeMigration } from '../../../../scripts/hosted-rallar/controller/migration-judge/judge-migration.ts';

const migrationsDirectory = path.resolve(__dirname, '../../../../apps/api-v1/prisma/migrations');
const earlier = ['CREATE TABLE rooms (id bigint NOT NULL, title varchar(36), body text, size integer, code char(4));'];

describe('a migration that the build before does not notice', () => {
    it.each([
        ['a table', 'CREATE TABLE notes (id uuid NOT NULL PRIMARY KEY, title text UNIQUE, CHECK (title <> \'\'));'],
        ['tables that refer to each other only', 'CREATE TABLE a (id int PRIMARY KEY); CREATE TABLE public.b (a int REFERENCES "a" (id));'],
        [
            'a rule and a unique index on a table of its own',
            'CREATE TABLE a (b int); ALTER TABLE a ADD CONSTRAINT c CHECK (b > 0), ALTER b SET NOT NULL; CREATE UNIQUE INDEX i ON a (b);'
        ],
        ['an index', 'CREATE INDEX i ON rooms (title, (reverse(body)) COLLATE "C") WHERE size > 1;'],
        ['an index for some rows', 'CREATE INDEX i ON rooms (id) WHERE size = -1 AND size IN (-2, -3) AND title ~* \'x\' AND body IS NULL;'],
        ['a column that may be empty', 'ALTER TABLE "rooms" ADD COLUMN "note" TEXT, ADD IF NOT EXISTS other timestamp(6) with time zone NULL;'],
        [
            'a column with a default',
            'ALTER TABLE rooms ADD COLUMN a bigint NOT NULL DEFAULT 0, ADD b text DEFAULT (\'x\' || \',\') NOT NULL, ADD c numeric(4, 2)[];'
        ],
        ['a default that is a call', 'ALTER TABLE rooms ADD made timestamptz NOT NULL DEFAULT now();'],
        ['a filled column of its own', 'ALTER TABLE rooms ADD COLUMN a int NOT NULL DEFAULT 0; UPDATE rooms r SET a = greatest(1, size) WHERE size > 1;'],
        ['longer text', 'ALTER TABLE rooms ALTER COLUMN title TYPE varchar(128), ALTER body SET DATA TYPE text;'],
        ['text without a limit', 'ALTER TABLE rooms ALTER title TYPE text;'],
        [
            'a sequence, statistics and a comment',
            'CREATE SEQUENCE s; ALTER SEQUENCE s CACHE 1; CREATE STATISTICS t ON id, title FROM rooms; ANALYZE rooms; COMMENT ON TABLE rooms IS \'x\';'
        ],
        [
            'words of SQL in comments, text and names',
            '-- DROP TABLE rooms;\n/* DROP /* nested */ TABLE rooms; */ ALTER TABLE rooms ADD "drop ; table" TEXT DEFAULT $a$; DROP TABLE rooms; $$ $a$;'
        ],
        ['nothing but a comment', '-- Nothing to do.\n']
    ])('adds %s', (_what, sql) => {
        expect(judgeMigration(sql, earlier)).toEqual({ breaks: [], worksSince: [], misspelledReasons: [] });
    });
});

describe('a migration that the build before may not stand', () => {
    it.each([
        ['DROP TABLE rooms;', 'removes something: DROP TABLE ROOMS'],
        ['DROP INDEX IF EXISTS i; CREATE INDEX i ON rooms (size);', 'removes something'],
        ['ALTER TABLE rooms DROP COLUMN body;', 'removes something'],
        ['ALTER TABLE rooms ADD a int, DROP body;', 'removes something'],
        ['ALTER TABLE rooms RENAME COLUMN body TO text;', 'renames something'],
        ['ALTER TABLE rooms RENAME TO halls;', 'renames something'],
        ['ALTER TABLE rooms ALTER body SET NOT NULL;', 'makes a column required'],
        ['ALTER TABLE rooms ADD a int; ALTER TABLE rooms ALTER a SET NOT NULL;', 'makes a column required'],
        ['ALTER TABLE rooms ALTER COLUMN body SET DEFAULT \'\';', 'cannot judge'],
        ['ALTER TABLE rooms ADD COLUMN a int NOT NULL;', 'a required column without a default'],
        ['ALTER TABLE rooms ADD COLUMN a int DEFAULT NULL NOT NULL;', 'a required column without a default'],
        ['ALTER TABLE rooms ADD COLUMN a int UNIQUE;', 'a column with a rule of its own'],
        ['ALTER TABLE rooms ADD COLUMN a int NULL CHECK (size > 0);', 'a column with a rule of its own'],
        ['ALTER TABLE rooms ADD COLUMN a int DEFAULT 1 REFERENCES others;', 'a column with a rule of its own'],
        ['ALTER TABLE rooms ADD COLUMN a bigint GENERATED ALWAYS AS (size / 0) STORED;', 'a column with a rule of its own'],
        ['ALTER TABLE rooms ADD COLUMN a mood;', 'a type that is not built in'],
        ['ALTER TABLE rooms ALTER title TYPE varchar(35);', 'not known to be wider text'],
        ['ALTER TABLE rooms ALTER body TYPE varchar(9000);', 'not known to be wider text'],
        ['ALTER TABLE rooms ALTER code TYPE text;', 'not known to be wider text'],
        ['ALTER TABLE rooms ALTER size TYPE bigint;', 'not known to be wider text'],
        ['ALTER TABLE rooms ALTER title TYPE text USING lower(title);', 'not known to be wider text'],
        ['ALTER TABLE others ALTER title TYPE text;', 'not known to be wider text'],
        ['ALTER TABLE rooms ADD CONSTRAINT c CHECK (size > 0);', 'a rule that rows of the build before can break'],
        ['ALTER TABLE rooms ADD UNIQUE (title);', 'a rule that rows of the build before can break'],
        ['CREATE UNIQUE INDEX i ON rooms (title);', 'a unique index on rooms'],
        ['CREATE INDEX i ON rooms ((body::jsonb));', 'a cast that can fail'],
        ['CREATE INDEX i ON rooms ((1 / size));', 'a calculation that can fail'],
        ['CREATE INDEX i ON rooms ((size -1));', 'a calculation that can fail'],
        ['CREATE INDEX i ON rooms (id) WHERE size + 1 > 2;', 'a calculation that can fail'],
        ['CREATE TABLE a (b TEXT, FOREIGN KEY(b)REFERENCES "rooms"(title));', 'refers to rooms'],
        ['CREATE TABLE IF NOT EXISTS rooms (id int); CREATE UNIQUE INDEX i ON rooms (title);', 'a unique index on rooms'],
        ['CREATE TABLE a PARTITION OF rooms FOR VALUES IN (1);', 'more than its own list of columns'],
        ['CREATE TABLE a (b TEXT)INHERITS(rooms);', 'more than its own list of columns'],
        ['CREATE TABLE a AS SELECT * FROM rooms;', 'more than its own list of columns'],
        ['UPDATE rooms SET body = \'\';', 'rewrites rows'],
        ['ALTER TABLE rooms ADD a bool; ALTER TABLE rooms ADD b boolean; UPDATE rooms SET b = size IS DISTINCT FROM 1, body = NULL;', 'rewrites rows'],
        ['ALTER TABLE rooms ADD COLUMN IF NOT EXISTS body text; UPDATE rooms SET body = \'\';', 'rewrites rows'],
        ['INSERT INTO rooms (id) VALUES (1);', 'adds or removes rows'],
        ['DELETE FROM rooms;', 'adds or removes rows'],
        ['TRUNCATE rooms;', 'adds or removes rows'],
        ['WITH gone AS (DELETE FROM rooms RETURNING *) SELECT * FROM gone;', 'cannot judge'],
        ['CREATE TRIGGER t BEFORE INSERT ON rooms EXECUTE FUNCTION f();', 'cannot judge'],
        ['DO $$ BEGIN DROP TABLE rooms; END $$;', 'cannot judge'],
        ['ALTER SEQUENCE s CACHE 1 RESTART;', 'cannot judge'],
        ['-- a comment ends here\rDROP TABLE rooms;', 'removes something'],
        ['ALTER TABLE rooms ADD b TEXT DEFAULT \'--\'; DROP TABLE rooms;', 'removes something'],
        ['CREATE TABLE a (b TEXT DEFAULT \'\n--\'); DROP TABLE rooms;', 'removes something'],
        ['CREATE TABLE a (b TEXT /* -- */); DROP TABLE rooms;', 'removes something'],
        ['CREATE TABLE a (b TEXT DEFAULT E\'\\\'\'); DROP TABLE rooms; --\')', 'removes something'],
        ['CREATE TABLE a (b TEXT DEFAULT E\'x\'\n\'\\\'\'); DROP TABLE rooms; --\')', 'removes something'],
        ['CREATE TABLE a (b TEXT DEFAULT E\'x\' -- more\n\'\\\'\'); DROP TABLE rooms; --\')', 'removes something'],
        ['CREATE TABLE "a;b" (b TEXT DEFAULT $x$ $$ $x$); DROP TABLE rooms;', 'removes something'],
        ['CREATE TABLE a (b TEXT DEFAULT \'open);', 'cannot tell'],
        ['CREATE TABLE a (b TEXT); /* open', 'cannot tell'],
        ['CREATE TABLE U&"a" (b TEXT);', 'cannot tell']
    ])('%s', (sql, text) => {
        expect(judgeMigration(sql, earlier).breaks).toContainEqual(expect.stringContaining(text));
    });

    it('does not take a type for granted that an earlier migration may have changed', () => {
        for (const change of ['DO $$ BEGIN END $$;', 'ALTER TABLE rooms RENAME body TO title;', 'CREATE TABLE IF NOT EXISTS rooms (title varchar(9));']) {
            expect(judgeMigration('ALTER TABLE rooms ALTER title TYPE varchar(40);', [...earlier, change]).breaks).toHaveLength(1);
        }
    });

    it('does not take the type of a column with a sort order of its own for known, because a new type drops that order', () => {
        for (
            const sql of [
                'CREATE TABLE names (name varchar(36) COLLATE "C");',
                'CREATE TABLE names (name varchar(4)); ALTER TABLE names ALTER name TYPE varchar(36) COLLATE "C";'
            ]
        ) {
            expect(judgeMigration('ALTER TABLE names ALTER name TYPE varchar(40);', [sql]).breaks).toHaveLength(1);
        }
    });
});

describe('the reason in a migration', () => {
    const removal = 'ALTER TABLE rooms DROP body;';

    it('names the pull requests since which every build works with it, and keeps what it is for', () => {
        const judgement = judgeMigration(
            `-- Works with every build since #12: nothing reads it.\n-- Works with every build since #15: nor writes it.\n${removal}`,
            earlier
        );

        expect(judgement).toMatchObject({ breaks: [expect.stringContaining('removes something')], worksSince: [12, 15] });
    });

    it.each([
        '-- Works with every build since #12',
        '-- Works with every build since #12:',
        '-- works with the build before, see #12: fine',
        '/* Works with every build since #12: in a block */',
        'ALTER TABLE rooms ADD a TEXT DEFAULT \'\n-- Works with every build since #12: in a text\n\';'
    ])('has one form: %s', (comment) => {
        expect(judgeMigration(`${comment}\n${removal}`, earlier).worksSince).toEqual([]);
    });

    it.each([
        'works with every build since #12: nothing reads it.',
        'Works with every build since #12',
        'Works with every build since #<12>: nothing reads it.'
    ])('is reported when it is there in another form: %s', (reason) => {
        expect(judgeMigration(`-- ${reason}\n${removal}`, earlier)).toMatchObject({ worksSince: [], misspelledReasons: [reason] });
    });

    it('is not seen in an ordinary comment', () => {
        expect(judgeMigration(`-- This column works with the build before.\n${removal}`, earlier).misspelledReasons).toEqual([]);
    });

    it('does not count when nobody can tell where the statements end', () => {
        expect(judgeMigration('-- Works with every build since #12: fine.\nDROP TABLE "rooms', earlier).worksSince).toEqual([]);
    });
});

describe('the migrations up to 2027-01-01', () => {
    // Read by a person, one by one. An index that is removed says nothing about whether it was unique, so its file must say why.
    const breaks: Readonly<Record<string, string>> = {
        '20260416124500_runtime_state_store_expire_at_ts_required': 'makes a column required',
        '20260416162000_resource_inbox_expire_ts_required': 'makes a column required',
        '20260710221500_runtime_state_store_c_prefix_index': 'removes something',
        '20260723170000_crdt_trusted_identity_required': 'makes a column required',
        '20260902150000_coalesced_work_window_anchor': 'rewrites rows',
        '20260902200000_connect_trigger_latch_settle': 'rewrites rows',
        '20260903120000_connect_trigger_latch_supersedes': 'rewrites rows',
        '20260908120000_resource_inbox_status_type_created_row_index': 'removes something',
        '20261016120000_runtime_state_store_reversed_key_index': 'removes something'
    };
    const names = readdirSync(migrationsDirectory).filter((name) => /^\d{14}_/u.test(name) && name < '20270101').toSorted();
    const readSql = (name: string) => readFileSync(path.join(migrationsDirectory, name, 'migration.sql'), 'utf8');

    it('are all here', () => {
        expect(names).toHaveLength(29);
        expect(names).toEqual(expect.arrayContaining(Object.keys(breaks)));
    });

    it.each(names.map((name) => [name, breaks[name] ?? 'keeps the way back'] as const))('%s: %s', (name, verdict) => {
        const judged = judgeMigration(readSql(name), names.filter((other) => other < name).map(readSql));

        expect(judged.breaks.length === 0 ? 'keeps the way back' : judged.breaks.join('; ')).toContain(verdict);
    });
});
