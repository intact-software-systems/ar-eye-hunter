# A new decision has a file of its own, and no pull request adds a line to a shared list for it

### TOOL6

- Date: 2026-12-27
- Status: In force
- Question: "Shall I start a session that builds both?" It was put with a proposal of two parts, and this entry carries the
  first: "Remove the cause: each decision gets its own file, and PRs no longer edit the shared list. That's how the game
  assets already do it. Those 9 conflicts would then no longer arise. The open PRs would have to be adjusted to it once." The
  second part, the documentation lane and the reuse of a green build, is a decision of its own.
- Options: "Build both" and "Only the docs lane".
- Decision: "Build both". An entry is `docs/decisions/<area>/<id>.md`: its title as the first heading, then `### <ID>`. The
  files that hold several entries stay where they are, keep their entries and take no new one. The indexes (`alm.md` and the
  tables of the other areas) take no new line; the titles of the new entries are the first headings of their files, which a
  search lists. A status is changed in the entry alone.
- What holds it: `npm run check:decision-records`, a phase of the Governance Gate. It fails on a new entry outside its own
  file or without a title, on a changed index line, and on an id that names two entries in the branch or in the tree that merging it into
  `origin/main` gives. Two pull requests that take one id now add the same file, so Git reports it as a conflict too.
- Why the older entries were not split, as the working session decided it: 20 open pull requests edit those files. Moving 1,360
  entries would conflict with each of them and break the links to `d962-onwards.md#d…`, and would remove no conflict that
  the rule for new entries does not remove.
- Measured on `main` at 52c04e6ce, where 159 of the 207 commits since 20 December touch `alm.md` or `d962-onwards.md`. The 20
  open pull requests that add entries to existing areas, merged one after another by `git merge-tree`: 15 of 20 conflict in
  the decision record in the old layout, 2 of 20 after `--move`. Those two are real: D1370 is two different decisions in
  #1309 and #1373, which the old layout joins without a word, and #1460 carries a changed copy of #1451's D1278. Against `main` alone, none of them conflicts in the record. No line of any entry is lost by the move.
- Reason, as the question or the chosen option gives it: the shared list and the shared file are the cause of the conflicts.
- What a pull request from before this rule does, once, before it merges `main` (13 of 32 conflict in the record if they merge
  first): commit the work; run the move from a checkout of `main`, because the branch does not have the script yet; format;
  commit; merge `main`. A stack does this in the parent and in the child before the one is merged into the other.

  ```sh
  git fetch origin main && git worktree add --detach ../main-checkout origin/main
  node ../main-checkout/scripts/decision-records/check-decision-records.ts --move
  git add docs plans && npx dprint fmt $(git diff --cached --name-only --diff-filter=d)
  git add docs plans && git commit -m 'Give the new decisions their own files'
  git merge origin/main
  git worktree remove ../main-checkout
  ```

- Limits: two pull requests that change the status of the same older entry still conflict, as they should. The check compares
  with `main` as it is when it runs, so a merging session repeats it on the newest `main`.
- Code and tests: `scripts/decision-records/`, `scripts/governance-gate/governance-gate-phases.mjs`,
  `packages/tests/repo/decision-records/check-decision-records.test.ts`
- Source: the maintainer's answer of 2026-12-27, relayed by the coordinating session.
