/** Dictionary namespace for voice conversation controls. */
export declare const NS = "voice-conversation";
/** English dictionary and key source. */
export declare const en: {
    start: string;
    hangup: string;
    retry: string;
    paused: string;
    connecting: string;
    listening: string;
    recognizing: string;
    thinking: string;
    speaking: string;
    stopping: string;
    unavailable: string;
    permission: string;
    microphone: string;
    playback: string;
    connection: string;
    recognition: string;
    synthesis: string;
    submission: string;
    cancellation: string;
    backlog: string;
};
/** Chinese call controls, checked against the English keys. */
export declare const zh: {
    start: string;
    hangup: string;
    retry: string;
    paused: string;
    connecting: string;
    listening: string;
    recognizing: string;
    thinking: string;
    speaking: string;
    stopping: string;
    unavailable: string;
    permission: string;
    microphone: string;
    playback: string;
    connection: string;
    recognition: string;
    synthesis: string;
    submission: string;
    cancellation: string;
    backlog: string;
};
/** Japanese call controls and recovery advice. */
export declare const ja: {
    paused: string;
    start: string;
    hangup: string;
    retry: string;
    connecting: string;
    listening: string;
    recognizing: string;
    thinking: string;
    speaking: string;
    stopping: string;
    unavailable: string;
    permission: string;
    microphone: string;
    playback: string;
    connection: string;
    recognition: string;
    synthesis: string;
    submission: string;
    cancellation: string;
    backlog: string;
};
/** Spanish call controls and recovery advice. */
export declare const es: {
    paused: string;
    start: string;
    hangup: string;
    retry: string;
    connecting: string;
    listening: string;
    recognizing: string;
    thinking: string;
    speaking: string;
    stopping: string;
    unavailable: string;
    permission: string;
    microphone: string;
    playback: string;
    connection: string;
    recognition: string;
    synthesis: string;
    submission: string;
    cancellation: string;
    backlog: string;
};
/** French call controls and recovery advice. */
export declare const fr: {
    paused: string;
    start: string;
    hangup: string;
    retry: string;
    connecting: string;
    listening: string;
    recognizing: string;
    thinking: string;
    speaking: string;
    stopping: string;
    unavailable: string;
    permission: string;
    microphone: string;
    playback: string;
    connection: string;
    recognition: string;
    synthesis: string;
    submission: string;
    cancellation: string;
    backlog: string;
};
/** German call controls and recovery advice. */
export declare const de: {
    paused: string;
    start: string;
    hangup: string;
    retry: string;
    connecting: string;
    listening: string;
    recognizing: string;
    thinking: string;
    speaking: string;
    stopping: string;
    unavailable: string;
    permission: string;
    microphone: string;
    playback: string;
    connection: string;
    recognition: string;
    synthesis: string;
    submission: string;
    cancellation: string;
    backlog: string;
};
/** Russian call controls and recovery advice. */
export declare const ru: {
    paused: string;
    start: string;
    hangup: string;
    retry: string;
    connecting: string;
    listening: string;
    recognizing: string;
    thinking: string;
    speaking: string;
    stopping: string;
    unavailable: string;
    permission: string;
    microphone: string;
    playback: string;
    connection: string;
    recognition: string;
    synthesis: string;
    submission: string;
    cancellation: string;
    backlog: string;
};
/** Portuguese call controls and recovery advice. */
export declare const pt: {
    paused: string;
    start: string;
    hangup: string;
    retry: string;
    connecting: string;
    listening: string;
    recognizing: string;
    thinking: string;
    speaking: string;
    stopping: string;
    unavailable: string;
    permission: string;
    microphone: string;
    playback: string;
    connection: string;
    recognition: string;
    synthesis: string;
    submission: string;
    cancellation: string;
    backlog: string;
};
declare module '@deepseek-ai/dsh-client-ui-slots' {
    interface LocaleNamespaceMap {
        /** Voice call controls and operation failures. */
        'voice-conversation': keyof typeof en;
    }
}
