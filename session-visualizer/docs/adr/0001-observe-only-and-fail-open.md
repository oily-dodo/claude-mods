# ADR-0001: The mod only observes and never changes the session

Status: Accepted
Owner: Oily Dodo Enterprises LLC
Date: 2026-11-26
Links: [glossary](../glossary/GLOSSARY.md)

## Context

The Viz draws what a session does, so its hooks sit on tool calls, turns,
prompts and the settings hooks (`classic.<Event>`). Those are the same places
where a hook can deny a call, rewrite an input or hold a call up. One reason
people want the Viz is to see which hooks run long or time out, and the obvious
next step would be to act on that: stretch a timeout, skip a slow hook, retry.

The alternatives were a mod that also acts on what it sees, or a mod that only
watches. A mod that acts could fix problems it finds. It would also be one more
thing between a person and their session, and a bug in a drawing would become a
bug in their work.

## Decision

We will make every hook in this mod passive. A hook records the Activity, then
returns `next(e)` with the original event, untouched. It never denies, rewrites,
delays on purpose or answers in place of the engine. If recording fails, the
error is swallowed and the session carries on (fail-open). The only things the
mod reads are the engine's own events and the configured hook timeouts, and it
writes nothing outside its own state.

This does not apply to the mod's own `/session-viz` commands and its own pane, which it
may open, close and draw freely.

## Consequences

- Benefits: the mod is safe to leave on. If it breaks, the Viz freezes or goes
  blank and the session is unaffected. Anyone installing it can trust that it
  only reads.
- Costs and risks: it can show a hook timing out but cannot fix it. Awaiting
  `next(e)` to time a hook keeps the mod in the call chain for that event, so
  the mod must stay fast and never hold the chain longer than the event itself.
- Follow-up: tests assert that results pass through unchanged, that a thrown
  recording error never reaches the session, and that no hook returns `deny` or
  a rewritten event. Owner: Oily Dodo Enterprises LLC. Tracked in the build plan, Phase 2 and 4.
- Revisit when: a feature genuinely needs to act on the session, such as
  adjusting a hook timeout. That belongs in a separate mod or a new ADR that
  supersedes this one.
