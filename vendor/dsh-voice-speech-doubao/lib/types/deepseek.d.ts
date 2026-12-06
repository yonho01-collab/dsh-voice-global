/** Upload a validated WAV and return its bounded final transcript. */
export declare function deepseekRecognize(wav: Buffer, url: string, headers: Record<string, string>, maxBytes: number, maxText: number, signal: AbortSignal): Promise<string>;
/** Stream mono 24 kHz PCM, requiring a successful finish event before returning. */
export declare function deepseekSynthesize(text: string, speaker: 'stella' | 'tide', endpoint: string, headers: Record<string, string>, maxBytes: number, signal: AbortSignal, emit: (audio: Buffer) => void): Promise<void>;
