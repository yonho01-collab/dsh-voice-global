/** One Session-bound call owns capture, recognition, speech and cancellation. */
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import type { VoiceSpeechCatalog } from '@deepseek-ai/dsh-voice-speech-doubao/types';
import type { TypertClientRemote } from '@deepseek-ai/dsh-typert-protocol';
import { type CallAudio } from './audio.ts';
/** Localized call feedback; raw Host diagnostics are not displayed. */
export type CallFailure = 'unavailable' | 'permission' | 'microphone' | 'playback' | 'connection' | 'recognition' | 'submission' | 'cancellation' | 'backlog';
/** A complete local call state; a synthesis warning lasts until the next speech onset. */
export type CallState = {
    phase: 'idle' | 'connecting' | 'listening' | 'recognizing' | 'thinking' | 'speaking' | 'stopping' | 'paused';
    warning?: 'synthesis';
} | {
    phase: 'error';
    failure: CallFailure;
};
/** Generated speech methods, shared by the mounted Client namespace. */
export type SpeechRemote = TypertClientRemote['voiceSpeech'];
/** Host call registration; the stream owns the current Session's communication state. */
export type PersonalCallRemote = Pick<TypertClientRemote['personalAgent'], 'call'>;
/** One call; closing it leaves already submitted Agent work under ordinary Session control. */
export declare class VoiceCall {
    private readonly binding;
    private readonly remote;
    private readonly personal;
    private readonly audio;
    private readonly publish;
    private readonly release;
    private readonly ready;
    private readonly detection;
    private readonly lifetime;
    private speech;
    private readonly tasks;
    private output;
    private speechTail;
    private recognitionTail;
    private cancellation;
    private admission;
    private recognition;
    private generation;
    private eventSeq;
    private lastTurnStartSeq;
    private lastTurnEndSeq;
    private pendingInput;
    private recording;
    private transcriptParts;
    private queuedUtterances;
    private speaking;
    private disposeEvents;
    private disposeStatus;
    private disposal;
    private readonly pauseLeases;
    private backgroundPause;
    private audioTransitions;
    private audioReady;
    private audioPaused;
    private warning;
    private vad;
    private get paused();
    constructor(binding: SessionBinding, remote: SpeechRemote, personal: PersonalCallRemote, audio: CallAudio, publish: (state: CallState) => void, release: () => void, ready?: Promise<SessionBinding>, detection?: (initial: Pick<VoiceSpeechCatalog, 'threshold' | 'minSpeechMs'>) => Pick<VoiceSpeechCatalog, 'threshold' | 'minSpeechMs'>);
    /**
     * Start capture with playback unlocked by the user's click.
     * @returns after startup settles.
     */
    start(): Promise<void>;
    private begin;
    private connectPresence;
    private interrupt;
    private observeInput;
    private wasClaimed;
    private waitIdle;
    private withLifetime;
    private recognize;
    private submitTranscript;
    private speak;
    private stopSpeech;
    private stopped;
    private publishLive;
    /**
     * Keep the call paused while its page is hidden.
     * @param hidden - whether the owning page is hidden.
     * @returns after capture and playback reach the requested state.
     */
    setBackgrounded(hidden: boolean): Promise<void>;
    /**
     * Pause microphone admission and audio without cancelling Agent work.
     * @returns a resume command for the same still-live call.
     */
    pauseForPreview(): Promise<() => Promise<void>>;
    private acquirePause;
    private releasePause;
    private synchronizeAudio;
    private fail;
    private track;
    /**
     * Stop self-owned audio and requests without cancelling already submitted Agent work.
     * @param showIdle - clear call feedback on explicit hangup; false preserves an error.
     * @returns after self-owned work settles.
     */
    dispose(showIdle?: boolean): Promise<void>;
}
