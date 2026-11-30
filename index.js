/**
 * Host half of dsh-voice-global.
 *
 * The whole feature lives in the browser: the Client module owns the floating
 * dock, the microphone pipeline, and the dedicated voice session. Speech
 * recognition and synthesis are provided by whichever speech plugin is already
 * mounted in the profile (`ctx.remote.voiceSpeech`), so this half registers no
 * service of its own.
 */
export function apply() {}
