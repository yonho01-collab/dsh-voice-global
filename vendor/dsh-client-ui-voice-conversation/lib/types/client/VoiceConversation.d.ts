import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import type { CallState } from './call.ts';
import { NS } from './locales.ts';
/** Plain call commands and the renderer-bound state source. */
export interface VoiceConversationInjected {
    /** Begin a call or replace one that ended with an error. */
    start: (sessionId: SessionId) => void;
    /** Close the Session's call and release its own audio resources. */
    hangup: (sessionId: SessionId) => void;
    hooks: {
        voiceCalls: HostObservable<ReadonlyMap<SessionId, CallState>>;
    };
}
/** Composer activity props derived from its declared slot and injected contribution. */
export type VoiceConversationProps = Pick<PropsRuntime<'conversation.input.activity'>, 'sessionId' | 'locked' | 'onActiveChange'> & PropsLocale<typeof NS> & InjectFace<VoiceConversationInjected>;
/** Render a call action, its in-place state, and recoverable failures. */
export declare function VoiceConversation({ sessionId, locked, onActiveChange, start, hangup, useVoiceCalls, t }: VoiceConversationProps): import("react").JSX.Element;
