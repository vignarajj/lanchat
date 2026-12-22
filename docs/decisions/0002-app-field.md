# Decision 0002 — games and polls ride inside chat messages

Date: 2026-12-22 · Status: accepted · Scope: 0.12

An optional `app` field on the existing `msg` and `group-msg` frames, not new
frame kinds. Offline queueing, acknowledgements, group catch-up and storage then
work unchanged, the payload version and signalling protocol stay as they are, and
older apps show the message text. The cost: steps are stored as messages, so
every place that reads messages has to skip the silent ones (`isSilent`). Each
game move carries the whole move list, so a missed message loses nothing.
