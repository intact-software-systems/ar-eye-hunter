# Repo Code-Style Exception Registry

This registry records approved persistent exceptions to the authoritative
[repo TypeScript coding standard](../.agents/skills/rallar-code-writing/references/repo-code-style.md).
Do not register existing legacy files above the size thresholds
retroactively.

Add an entry only when a materially touched TypeScript file remains at or above
cognitive load 330, remains above the 1,200-line navigation backstop after the
data-literal discount, or a materially touched function remains above 60
physical lines. Materially touched means behavior, contracts, control flow,
state, lifecycle, structure, or responsibility changed. Import-only,
formatting-only, typo, and path-only changes do not trigger registration.
Declarative data files need no entry: the checker subtracts behavior-free
object and array literal lines before applying the backstop.

An exception records a deliberate human decision that keeping cohesive code
together is easier to understand than the available separation. It does not
suppress warnings of the full-repository checker, waive future review, or justify pass-through files
and helper chains. Keep size justifications here rather than in source comments.

This table is for people; the changed-file check does not read it. An approved
file or function also gets an entry in
`scripts/repo-style-check/reviewed-dispositions.mjs`, capped at the approved size.

## Required entry fields

Each entry records:

- Repository-relative path;
- Symbol, when the exception applies to a function, method, constructor,
  accessor, or callback;
- Exception category;
- Why cohesion is clearer than the available separation;
- Approval date and reviewer;
- Owner;
- Review or removal condition.

Use one of the accepted categories from the canonical standard: declarative
schema or protocol definition, static lookup data, structured test scenario,
parser or state-transition table, approved export-only package barrel, or
cohesive algorithm.

## Approved exceptions

| Repository-relative path                                                                            | Symbol                      | Exception category               | Why cohesion is clearer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Approval date and reviewer                                                                  | Owner                                 | Review or removal condition                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------- | --------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared/webrtc/qrtc-peer-connection.ts`                                                    | Entire file                 | cohesive algorithm               | Length only: Task53 native observation keeps exact PC/transport handles, error windows, operation publication and retirement beside native invocation. Stateless reads and finite translation are already separate; another stateful observer would split lifetime authority. Final shape is 1,722 effective lines: the 1,651 on main grew by the signal and candidate generation refusals of the RTC connection generation (PR #898), whose pure admission rule and hold bound live beside the queue drain in `flush-rtc-ice-candidate-queue.ts`. | 2026-10-05; explicit human approval in the RTC baseline conversation                        | Rallar realtime maintainers           | Reassess when native capture or peer ownership changes materially, or the file grows materially from this shape. Remove when a coherent separation meets the backstop and reduces indirection while preserving original effects. Function/cognitive limits and normal review still apply.             |
| `packages/shared/services/web-rtc-connection-service.ts`                                            | Entire file                 | cohesive algorithm               | Length only: Task53 setup, watchdog, termination issuer, deletion and captured evidence use the same original PeerEntry. Finite row translation is already separate; moving the remaining evidence decisions would split entry and deletion authority. Final shape is 1,360 effective lines.                                                                                                                                                                                                                                                       | 2026-10-05; explicit human approval in the RTC baseline conversation                        | Rallar realtime maintainers           | Reassess when service capture, setup or deletion ownership changes materially, or the file grows materially from this shape. Remove when a coherent separation meets the backstop and reduces indirection while preserving original effects. Function/cognitive limits and normal review still apply. |
| `apps/api-v1/src/group-state/to-group-state-command.ts`                                             | `toGroupStateCommand`       | parser or state-transition table | Length only: retain the 66-line exhaustive request-to-command switch so each protocol discriminant and its translation remain directly visible. Forwarding-family helpers add a navigation hop without a separate responsibility.                                                                                                                                                                                                                                                                                                                  | 2026-11-01; explicit maintainer approval for PR #763 in the scheduled-sessions conversation | API-v1 group-state maintainers        | Reassess when the dispatch changes materially or grows beyond this approved shape. Remove when a genuine translation responsibility can be separated while preserving exhaustive routing and reducing indirection. Other standards still apply.                                                       |
| `packages/shared-server/rallar-system/group-state/mutation/orchestration/compute-group-mutation.ts` | `computeFreshGroupMutation` | parser or state-transition table | Length only: retain the 62-line exhaustive command-to-computation switch so each mutation discriminant leads directly to its pure domain computation. Forwarding-family helpers obscure this routing without owning a separate decision.                                                                                                                                                                                                                                                                                                           | 2026-11-01; explicit maintainer approval for PR #763 in the scheduled-sessions conversation | Shared-server group-state maintainers | Reassess when the dispatch changes materially or grows beyond this approved shape. Remove when a genuine computation responsibility can be separated while preserving exhaustive routing and reducing indirection. Other standards still apply.                                                       |
