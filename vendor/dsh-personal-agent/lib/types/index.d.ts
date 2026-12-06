/** Session-bound call guidance; legacy service identity is retained for installed clients. */
import { Context, type Volatile } from '@deepseek-ai/cordis';
import type { SessionId } from '@deepseek-ai/dsh-session';
import { TypertRemoteService, type RemoteStream } from '@deepseek-ai/dsh-typert-protocol';
import z from '@deepseek-ai/schemastery';
import type { PersonalAgentCallState, PersonalAgentCatalog } from './types.ts';
export type * from './types.ts';
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Personal preset guidance and Session-bound voice state. */
        personalAgent: PersonalAgent;
    }
}
/** Deployment defaults and live-editable personal guidance. */
export interface Config {
    /** Legacy compatibility field; no preset is registered or mounted. */
    basePreset: string;
    /** Legacy compatibility field; never injected into model requests. */
    basePrompt: Volatile<string>;
    /** User-editable speech guidance, applied to every Session in a call. */
    callPrompt: Volatile<string>;
}
/** Plain Loader configuration before volatile fields become live references. */
export interface Options {
    basePreset?: string;
    basePrompt?: string;
    callPrompt?: string;
}
/** No state transition starts a model turn; the next ordinary request records the current channel. */
export default class PersonalAgent extends TypertRemoteService {
    private readonly config;
    static inject: string[];
    static Config: z<Options, Config>;
    private readonly lifetime;
    private readonly calls;
    private readonly settingsNamespace;
    constructor(ctx: Context, config: Config);
    /**
     * Read saved guidance and its configuration namespace without starting a conversation.
     * @param signal - request cancellation.
     * @returns saved prompts and the addressable settings entry, when present.
     */
    catalog(signal: AbortSignal): PersonalAgentCatalog;
    /**
     * Hold voice context until the caller disconnects, the Session closes, or this service unloads.
     * @param sessionId - existing live Session whose next request receives the voice state.
     * @param signal - call lifetime; cancellation synchronously withdraws this registration.
     * @returns one acknowledgement after registration; closing the stream withdraws only its own call.
     */
    call(sessionId: SessionId, signal: AbortSignal): RemoteStream<PersonalAgentCallState>;
}
