/**
 * The letters an avatar shows for a name: "Ada Lovelace" → "AL",
 * "ada" → "A"; empty for a blank name.
 */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return ''
  const first = [...words[0]][0]
  if (words.length === 1) return first.toUpperCase()
  return (first + [...words[words.length - 1]][0]).toUpperCase()
}
