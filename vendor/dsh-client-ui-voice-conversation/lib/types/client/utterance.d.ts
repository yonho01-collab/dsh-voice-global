/** Sample-counted utterance detection and bounded, incremental speech text. */
import type { VoiceSpeechCatalog } from '@deepseek-ai/dsh-voice-speech-doubao/types';
/** ASR accepts mono PCM16 at this protocol-defined rate. */
export declare const CAPTURE_RATE = 16000;
/** Retain one second before speech onset and emit duration-bounded utterances. */
export declare class UtteranceDetector {
    private readonly config;
    private readonly onStart;
    private readonly onUtterance;
    private chunks;
    private samples;
    private onsetSamples;
    private silence;
    private active;
    private detection;
    constructor(config: Pick<VoiceSpeechCatalog, 'threshold' | 'minSpeechMs' | 'silenceMs' | 'maxUtteranceMs'>, onStart: () => void, onUtterance: (samples: Float32Array) => void);
    /**
     * Change onset detection while preserving an utterance already being recorded.
     * @param detection - saved threshold and minimum continuous speech duration.
     */
    configure(detection: Pick<VoiceSpeechCatalog, 'threshold' | 'minSpeechMs'>): void;
    /** Discard partial microphone input when capture is suspended. */
    reset(): void;
    private retainRecent;
    /**
     * Consume one microphone frame and emit a bounded utterance when its recording ends.
     * @param frame - consecutive mono 16 kHz microphone samples.
     */
    push(frame: Float32Array): void;
}
/**
 * Encode one utterance as canonical mono PCM16 WAV.
 * @param samples - 16 kHz samples.
 * @returns WAV bytes.
 */
export declare function encodeUtterance(samples: Float32Array): Uint8Array;
/**
 * Encode binary request fields.
 * @param bytes - recording bytes.
 * @returns canonical base64.
 */
export declare function base64(bytes: Uint8Array): string;
/** Split bounded sentences by Unicode code points, omitting text without letters or numbers. */
export declare class SpeechSentences {
    private readonly limit;
    private pending;
    constructor(limit: number);
    /**
     * Append text and release each complete sentence within the provider limit.
     * @param text - new assistant text delta.
     * @returns complete bounded sentences containing readable text.
     */
    push(text: string): string[];
    /**
     * Release the last incomplete sentence after a successful assistant settlement.
     * @returns the remaining text when it contains letters or numbers.
     */
    finish(): string[];
}
