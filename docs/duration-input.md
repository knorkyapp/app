# Entering a duration

Worked time is typed into one text field, on the phone and on the desktop:
`DurationInput` (`src/components/DurationInput.vue`), read by `readDuration`
(`src/utils/durationInput.ts`). It is about durations, never a time of day,
so it has no clock dials or AM/PM wheels.

## Behaviour

- **One field, a forgiving reader.** `1:30`, `1.5`, `1,5`, `1h30`, `90m` and
  `2 Std 15 Min` all mean what they say. The rules are under "What it reads".
- **While typing,** what the text is read as shows beside the field:
  "= 1 h 30 min". Screen readers hear it through `aria-live="polite"`.
- **On leaving the field** (or Enter), the text is rewritten in the format
  the app shows durations everywhere: the "Show durations as" setting
  (`1h 30m`, `1:30` or `1.50`). Each of those reads back as the same value.
- **Errors** appear under the field once the user leaves it or presses
  Enter, never while they are still typing, and never as an alert. Each one
  says what is wrong. The field gets `aria-invalid`, and `aria-describedby`
  points at the error, or at the format hint while there is none.
- **Enter** settles the field. On text it cannot read, it also stops the
  form from saving.
- **Keyboard:** Up and Down step by 15 minutes, with Shift by an hour, and
  never below 0 or above the limit.
- **Touch** (`pointer: coarse`):
  - Chips under the field add +15m, +30m and +1h to what is there; "Clear"
    empties it.
  - The field opens the number keypad (`inputmode="decimal"`). That keypad
    has no `:` or `h`, so an "ABC" button beside the field switches to the
    full keyboard and back.
  - All of these buttons are at least 44×44 px.
- **The value** (`v-model`) is whole minutes, in milliseconds. It is null
  while the text is empty or not a duration, and the owner does not save a
  null.
- **The default** is up to the owner: the edit-time dialog starts at
  today's tracked time, and "Add time" starts empty.

## What it reads

| Typed                                        | Read as                             | Rule                                                             |
| -------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------- |
| `1:30`, `0:45`, `10:00`, `:30`               | 1 h 30 min, 45 min, 10 h, 30 min    | clock style: hours, then two-digit minutes                       |
| `1:30:15`                                    | 1 h 30 min 15 s                     | seconds, for the inline edit of an exact entry                   |
| `1.5`, `1,5`, `.25`, `2.`                    | 1 h 30 min, 1 h 30 min, 15 min, 2 h | decimal hours, either separator                                  |
| `1h`, `1h30m`, `1h 30m`, `1H 30M`            | …                                   | unit tokens, spaces and case free                                |
| `90m`, `45min`, `2 hrs`, `1 hour 15 minutes` | …                                   | English unit words                                               |
| `2 Std 15 Min`, `1 Stunde`                   | …                                   | German unit words                                                |
| `1h30`, `1h 30`                              | 1 h 30 min                          | a number after a unit is in the next smaller unit, never 30 h    |
| `2m30`                                       | 2 min 30 s                          | the same rule, one unit down                                     |
| `2`                                          | 2 h                                 | a lone number is hours; `bareNumber: 'minutes'` makes it minutes |
| `30m 1h`                                     | 1 h 30 min                          | units in any order                                               |

## Edge cases

| Typed                                      | Result                             | Why                                                                      |
| ------------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------ |
| empty, spaces                              | nothing, no error                  | not finished yet                                                         |
| `0`                                        | 0, or "Enter more than 0 minutes." | the edit dialog may set today to 0; adding time needs some (`allowZero`) |
| `20s`                                      | rounds to 0 min                    | the field keeps whole minutes                                            |
| `1:75`, `1:30:75`                          | "minutes go up to 59"              | a clock's minutes stop at 59; 75 minutes is `1:15` or `75m`              |
| `1:5`, `1:300`                             | "two digits, e.g. 1:05 or 1:50"    | 1:05 or 1:50? asked, not guessed                                         |
| `-1h`, `-0:30`                             | "cannot be negative"               |                                                                          |
| `25h`, `24:01`                             | "At most 24h 0m per entry."        | one entry, one day; `maxMs` changes it                                   |
| `1 30`                                     | not a duration                     | two numbers without units: 1 h 30 min or 130?                            |
| `30 1h`                                    | not a duration                     | a number without a unit counts only last, after a unit                   |
| `1h 2h`                                    | not a duration                     | the same unit twice: added, or a typo?                                   |
| `1s30`                                     | not a duration                     | there is no unit below seconds                                           |
| `1..5`, `1x`, `soon`, `h`                  | not a duration                     |                                                                          |
| `1,50` in the decimal format               | 1 h 30 min                         | the app's own decimal output reads back                                  |
| a value set by the owner while not focused | shown in the app's format          | the owner reset it                                                       |
| the same while the user types              | the typed text stays               | never pulled from under the cursor                                       |
