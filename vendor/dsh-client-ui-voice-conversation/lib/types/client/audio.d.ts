/** Localized failure identity; provider details never enter this browser error. */
export declare class VoiceAudioError extends Error {
    readonly kind: 'unavailable' | 'permission' | 'microphone' | 'playback';
    constructor(kind: 'unavailable' | 'permission' | 'microphone' | 'playback');
}
/** Audio operations owned by a single call, independently replaceable in tests. */
export interface CallAudio {
    /**
     * Unlock playback from the user's start gesture.
     * @returns after the audio context is running.
     */
    activate(): Promise<void>;
    /**
     * Open the microphone for this call.
     * @param frame - consecutive mono 16 kHz samples.
     * @param failure - microphone interruption callback.
     * @param signal - capture lifetime.
     * @returns after capture starts.
     */
    capture(frame: (samples: Float32Array) => void, failure: () => void, signal: AbortSignal): Promise<void>;
    /**
     * Schedule one audio chunk after the previously accepted chunk.
     * @param encoded - base64 PCM16 mono audio.
     * @param sampleRate - provider's PCM rate.
     */
    append(encoded: string, sampleRate: number): void;
    /**
     * Wait for accepted playback.
     * @returns after all scheduled samples finish or are stopped.
     */
    drain(): Promise<void>;
    /** Stop every scheduled source immediately. */
    stopPlayback(): void;
    /** Suspend capture processing and playback while a call pause is held.
     * @returns after the audio context is suspended.
     */
    pause(): Promise<void>;
    /** Resume the existing audio resources after the call pause ends.
     * @returns after the context resumes.
     */
    resume(): Promise<void>;
    /**
     * Close audio resources.
     * @returns after microphone and context resources close.
     */
    dispose(): Promise<void>;
}
/** Browser resources for one call; late microphone grants release their tracks. */
export declare class BrowserCallAudio implements CallAudio {
    private readonly volume;
    private readonly meter;
    private context;
    private stream;
    private source;
    private worklet;
    private readonly nodes;
    private nextTime;
    private closed;
    private disposal;
    constructor(volume?: () => number, meter?: (level: number) => void);
    activate(): Promise<void>;
    capture(frame: (samples: Float32Array) => void, failure: () => void, signal: AbortSignal): Promise<void>;
    append(encoded: string, sampleRate: number): void;
    drain(): Promise<void>;
    stopPlayback(): void;
    pause(): Promise<void>;
    resume(): Promise<void>;
    dispose(): Promise<void>;
}
