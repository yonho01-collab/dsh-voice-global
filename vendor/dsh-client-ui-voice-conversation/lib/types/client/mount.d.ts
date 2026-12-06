/** Plugin-owned call instances, Session references, and Remote contribution. */
import type { Context } from '@deepseek-ai/cordis';
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol';
declare module '@deepseek-ai/dsh-api-session-controller/client' {
    interface SessionReferenceSourceMap {
        /** A Client microphone call retains its exact Session generation until cleanup. */
        voiceConversation: true;
    }
}
/** Dependencies used when mounting the generated namespace and call UI. */
export declare const inject: string[];
/**
 * Mount optional Remote and UI.
 * @param ctx - Client owner.
 * @param contribution - generated speech definitions.
 * @returns joined disposer.
 */
export declare function mountVoiceConversation(ctx: Context, contribution: TypertRemoteContribution): Promise<() => Promise<void>>;
