import type { VoicePreferences } from './types.ts';
/** Expected upstream failure, translated to the public Remote failure by its service. */
export declare class SpeechProviderFailure extends Error {
    readonly reason: 'network' | 'protocol' | 'rejected';
    /** @param reason - stable upstream failure category without response or credential contents. */
    constructor(reason: 'network' | 'protocol' | 'rejected');
}
/**
 * Validate a canonical browser recording before allocating provider resources.
 * @param encoded - complete WAV encoded as canonical base64.
 * @param maxBytes - maximum admitted decoded recording bytes.
 * @param maxDurationMs - maximum recording duration in milliseconds.
 * @returns PCM16 little-endian mono samples at 16 kHz, sharing the decoded buffer.
 */
export declare function recordingPcm(encoded: string, maxBytes: number, maxDurationMs: number): Buffer;
/**
 * Encode one version-one gzip-compressed Doubao binary request.
 * @param type - initial configuration or subsequent audio message.
 * @param last - whether this audio message completes the recording.
 * @param payload - JSON configuration or PCM audio bytes.
 * @returns complete binary protocol frame.
 */
export declare function asrFrame(type: 1 | 2, last: boolean, payload: Buffer): Buffer;
/**
 * Decode one final-result ASR response, rejecting framing and decompression overflow.
 * @param frame - complete provider binary message.
 * @param maxBytes - maximum compressed frame and decompressed payload size.
 * @returns completion flag and the current complete transcript.
 */
export declare function asrResult(frame: Buffer, maxBytes: number): {
    last: boolean;
    text: string;
};
/** Provider settings captured for one ASR operation. */
export interface RecognitionOptions {
    /** Provider WebSocket address. */
    url: string;
    /** Already resolved credential headers, retained only for this request. */
    headers: Record<string, string>;
    /** Resource granted to these credentials. */
    resourceId: string;
    /** Maximum provider message and decompressed JSON bytes. */
    maxFrameBytes: number;
    /** Maximum Unicode code points in the transcript. */
    maxTextLength: number;
}
/**
 * Recognize a completed recording; every exit joins the socket's close event.
 * @param pcm - validated 16 kHz mono PCM16 audio.
 * @param options - operation-local provider settings and credentials.
 * @param signal - combined caller, deadline, and service lifetime.
 * @returns final transcript, or an empty string when no speech was recognized.
 */
export declare function recognize(pcm: Buffer, options: RecognitionOptions, signal: AbortSignal): Promise<string>;
/** Provider settings captured for one synthesis operation. */
export interface SynthesisOptions {
    /** Provider SSE address. */
    url: string;
    /** Already resolved credential headers, retained only for this request. */
    headers: Record<string, string>;
    /** Resource compatible with the selected speaker. */
    resourceId: string;
    /** Validated request-local voice and delivery preferences. */
    voice: VoicePreferences;
    /** Requested mono PCM sampling rate. */
    sampleRate: number;
    /** Maximum buffered SSE characters and completed event bytes. */
    maxFrameBytes: number;
    /** Maximum decoded PCM bytes across the complete request. */
    maxAudioBytes: number;
}
/**
 * Read PCM chunks until explicit provider completion; disconnects remain failures.
 * @param text - validated sentence to synthesize.
 * @param options - operation-local provider settings and credentials.
 * @param signal - combined caller, deadline, and service lifetime.
 * @param emit - synchronous consumer of consecutive complete PCM16 samples.
 * @returns after successful completion or cancellation has closed the response.
 */
export declare function synthesizePcm(text: string, options: SynthesisOptions, signal: AbortSignal, emit: (audio: Buffer) => void): Promise<void>;
