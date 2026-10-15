# Sound effects

| File              | Source                                       |
| ----------------- | -------------------------------------------- |
| `task-start.webm` | Kenney, Interface Sounds, `maximize_006`     |
| `task-done.webm`  | Kenney, Interface Sounds, `confirmation_002` |

Source: <https://kenney.nl/assets/interface-sounds> (version 1.0).
License: CC0 1.0 Universal — <https://creativecommons.org/publicdomain/zero/1.0/>.
No attribution is required; this note records where the files came from.

The originals are Ogg Vorbis. They were re-encoded as mono Opus in WebM,
48 kbit/s, with their loudness evened out:

```sh
ffmpeg -i maximize_006.ogg -af "loudnorm=I=-18:TP=-2,apad=pad_dur=0.05" \
  -ac 1 -ar 48000 -c:a libopus -b:a 48k -map_metadata -1 task-start.webm
```
