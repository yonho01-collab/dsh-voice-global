/** Live-only Assistant text admission; history replacement never triggers playback. */
import type { SessionEventLikeEntry } from '@deepseek-ai/dsh-api-session-controller/client';
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types';
/** Admit text from this call's submissions and delivered Host reminders. */
export declare class VoiceOutput {
    private readonly limit;
    private readonly speak;
    private readonly stop;
    private readonly requests;
    private turn;
    private ownedTurn;
    private step;
    private text;
    private sentences;
    private readonly settled;
    constructor(limit: number, speak: (sentence: string) => void, stop: () => void);
    /**
     * Admit a future response only after the identified prompt reaches the Session log.
     * @param id - ordinary prompt receipt id created by this call.
     */
    expect(id: SessionRequestId): void;
    /** Invalidate response ownership after interruption or history replacement. */
    reset(): void;
    /**
     * Consume live response events without reading reasoning or tool results.
     * @param entries - newly appended or settled events, never a history baseline.
     */
    accept(entries: readonly SessionEventLikeEntry[]): void;
    private selectStep;
    private append;
}
