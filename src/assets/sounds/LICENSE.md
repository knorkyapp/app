# Sounds

| File         | Source                                       | License |
| ------------ | -------------------------------------------- | ------- |
| `rise.webm`  | Kenney, Interface Sounds, `maximize_006`     | CC0 1.0 |
| `chime.webm` | Kenney, Interface Sounds, `confirmation_002` | CC0 1.0 |
| `pop.webm`   | Kenney, Interface Sounds, `pluck_002`        | CC0 1.0 |
| `glass.webm` | Kenney, Interface Sounds, `glass_002`        | CC0 1.0 |
| `bong.webm`  | Kenney, Interface Sounds, `bong_001`         | CC0 1.0 |

Kenney: <https://kenney.nl/assets/interface-sounds> (version 1.0), licensed
CC0 1.0 Universal — <https://creativecommons.org/publicdomain/zero/1.0/>. No
attribution is required; this note records where the files came from.

Every file was re-encoded as mono Opus in WebM, 48 kbit/s, with its loudness
evened out:

```sh
ffmpeg -i maximize_006.ogg -af "loudnorm=I=-18:TP=-2,apad=pad_dur=0.05" \
  -ac 1 -ar 48000 -c:a libopus -b:a 48k -map_metadata -1 rise.webm
```
