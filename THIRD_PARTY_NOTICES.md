# Third-party notices

This bundle vendors the following MIT-licensed packages from the
[`crease123/voice-call`](https://github.com/crease123/voice-call) project, so a
profile does not need the separate `voice-call` bundle:

| Vendored package | Version | Copyright | Modified locally |
| --- | --- | --- | --- |
| `@deepseek-ai/dsh-voice-speech-doubao` | 0.3.10 | Copyright (c) 2026 lw | no |
| `@deepseek-ai/dsh-personal-agent` | 0.3.10 | Copyright (c) 2026 lw | no |
| `@deepseek-ai/dsh-client-ui-voice-conversation` | 0.3.10 | Copyright (c) 2026 lw | yes (see below) |

Each vendored directory keeps its original `LICENSE` file. No speech
credentials or provider keys are included.

## Local modification

`@deepseek-ai/dsh-client-ui-voice-conversation` is modified in one place: its
`registerUi()` registers a component into the single-value
`conversation.input.activity` seat, which dsh-voice-global's own composer panel
already occupies. The vendored build keeps everything else — including the
Remote mounts for `voiceSpeech` and `personalAgent`, which this bundle depends
on — and drops only that seat registration.

The change is recorded as a patch instead of an edited file, so a fresh
`0.3.10` copy of the package can be reproduced:

```
patches/vendor-client-ui-voice-conversation-drop-seat.patch
```

Base file: the package's published `lib/client.js` built from
`packages/experimental/client-ui-voice-conversation/src/client/mount.ts`
(release `0.3.10`). Apply or revert from the repository root with
`npm run vendor:patch` / `npm run vendor:patch:revert`; both are idempotent.

Known limitation: the reverse direction (this repository's vendor file →
pristine `0.3.10`) is byte-exact and is what `npm run vendor:patch:revert`
verifies. The forward direction (a freshly published `0.3.10` build → patched
file) has not been verified; it depends on how upstream's build formats the
dropped registration. Re-check with `git apply` if a pristine tarball becomes
available.

The other two vendored packages are used without modification.
