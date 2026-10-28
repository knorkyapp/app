# Time away and breaks

What the app does when the user leaves the computer while a timer runs, and
how breaks are taken and kept. Breaks are off by default (Settings →
Tracking → "Breaks"); the idle question works without them.

## The question after time away

On the desktop, after "Idle detection" minutes without input (5 by default)
with a timer running, the app asks the moment the user is back. It asks the
same after the app was closed with a timer running. The dialog
(`src/components/IdleDialog.vue`) names the period, how long it was, and
the running timers, then offers three answers. Each says what it does to
the timer:

| Answer                       | The away time                   | The timers                       |
| ---------------------------- | ------------------------------- | -------------------------------- |
| **Worked**                   | counts as work                  | keep running                     |
| **Stepped away**             | is dropped                      | run on from now                  |
| **Took a break** (breaks on) | is dropped and saved as a break | run on from now                  |
| **Didn't work**              | is dropped                      | stop at the moment the user left |

"Stepped away" and "Took a break" are the same answer: with breaks on, it
carries the second label and also saves the break. After a short spell it
is the suggested answer; after 4 hours or more (`LONG_AWAY_SECONDS`,
`src/composables/idle.ts`), "Didn't work" is.

The answers are carried out in `src/composables/useTimePrompt.ts`. A break
that cannot be saved is told in a toast; the away time stays dropped.

## A break by hand

With breaks on, a coffee cup (`src/components/BreakButton.vue`) sits in the
title bar, next to search. Where the player floats at the foot (a phone, a
narrow window), the cup floats with it, inside the player.

- **Click:** a break starts. This device's running timers stop, and the
  app remembers which ones (per device, in local storage).
- **While it runs:** the cup is filled in the accent colour and shows how
  long the break has run.
- **Click again:** the break ends, and the timers it stopped start again,
  except tasks done meanwhile or already running on another device.
- **Starting any timer** also ends a running break, without resuming
  anything else.

A running break keeps the cup visible even with breaks switched off, so a
break the AI assistant, the REST API or another device started can always
be ended here.

## How breaks are kept

- Breaks have their own table, `breaks` (start, end, device, note), not
  time entries. No sum of work time can include them.
- One break runs at a time, across devices: starting one while another
  runs joins it (`src/stores/breaks.ts`).
- They sync like every other table, when signed in.
- The report shows the breaks in its date range as a total next to the
  hours, when there are any. Breaks belong to no client or project, so the
  report's other filters do not apply to them.
- The AI assistant and the REST API can start and end breaks too
  ([ai-assistant.md](ai-assistant.md), [rest-api.md](rest-api.md)).

## Not in the app

On purpose, after looking at how other time trackers handle breaks (issue
#90): no reminders to take a break, and no automatic legal minimum breaks
(the German 30 minutes after 6 hours binds employers, not freelancers).
