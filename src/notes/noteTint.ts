import { noteColor, type Note, type NoteColor } from '@/domain/notes'

/**
 * The CSS custom properties that colour a note's card: `--note-bg` (the
 * theme's surface with a little of the colour in it), `--note-edge` (its
 * border) and `--note-muted` (grey text a little darker than the theme's, so
 * it keeps 4.5:1 on the colour). None for a note without a colour, or with one this app does not
 * know: the card keeps the theme's own look.
 */
export function noteTint(note: Pick<Note, 'color'>): Record<string, string> {
  const color = noteColor(note)
  return color === null ? {} : tintOf(color)
}

/** The same properties for one colour, as its swatch shows it. */
export function tintOf(color: NoteColor): Record<string, string> {
  const hue = `var(--note-${color})`
  return {
    '--note-bg': `color-mix(in oklab, ${hue} var(--note-mix), var(--surface))`,
    '--note-edge': `color-mix(in oklab, ${hue} 45%, var(--surface))`,
    '--note-muted': 'color-mix(in oklab, var(--text) 50%, var(--text-muted))',
  }
}
