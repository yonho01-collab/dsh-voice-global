/**
 * Host half of dsh-voice-global.
 *
 * The whole voice feature lives in the browser: the Client module owns the
 * dock, the microphone pipeline and the dedicated voice session.
 *
 * This half only declares the `voice-global` Agent preset through the bundle
 * patch (see cordis.patch.yml). The preset carries the spoken-language persona
 * and deliberately mounts no tools, so a call can talk but cannot touch files.
 * The Client asks for it when it creates the voice session.
 */
export function apply() {}
