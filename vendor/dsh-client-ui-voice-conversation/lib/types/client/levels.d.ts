/** Local microphone meters; samples and levels are never persisted or sent to the Host. */
import type { SessionId } from '@deepseek-ai/dsh-session/types';
/** Subscribe a mounted call visual to its own microphone. */
export declare function subscribeVoiceLevel(id: SessionId, listener: (level: number) => void): () => void;
/** Publish a bounded RMS level to this Session's visible call. */
export declare function publishVoiceLevel(id: SessionId, level: number): void;
