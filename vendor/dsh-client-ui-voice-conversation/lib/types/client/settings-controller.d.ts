/** Draft voice preferences, local volume, and one independently cancellable preview. */
import { type SnapshotStore } from '@deepseek-ai/dsh-client-store';
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client';
import type { VoicePreferences, VoiceSpeechCatalog } from '@deepseek-ai/dsh-voice-speech-doubao/types';
import type { CallAudio } from './audio.ts';
import type { SpeechRemote } from './call.ts';
/** Credential references are supplied by the Host; only presence is readable. */
export interface VoiceCredential {
    ref: string;
    configured: boolean;
    writable: boolean;
}
/** Host-owned fields editable by the voice settings form. */
export interface VoiceSettingsValues extends VoicePreferences {
    threshold: number;
    minSpeechMs: number;
    asrProvider?: 'deepseek' | 'doubao';
    ttsProvider?: 'deepseek' | 'doubao';
    deepseekSpeaker?: 'stella' | 'tide';
}
/** A panel draft includes device-local gain without adding it to Host settings. */
export interface VoiceSettingsDraft extends VoiceSettingsValues {
    volume: number;
}
/** Immutable panel state; opening starts a new draft from accepted values. */
export interface VoiceSettingsState {
    open: boolean;
    credentials?: Record<'apiKey' | 'appId' | 'accessToken', VoiceCredential>;
    credentialDraft?: Partial<Record<'apiKey' | 'appId' | 'accessToken', string>>;
    catalog?: VoiceSpeechCatalog;
    draft?: VoiceSettingsDraft;
    example: string;
    busy: boolean;
    preview: boolean;
    writable: boolean;
    failure?: 'loadError' | 'previewError' | 'saveError' | undefined;
}
/** Settings services and audio resources owned by this plugin instance. */
export interface VoiceSettingsDependencies {
    remote: SpeechRemote;
    credentials?: {
        describe: (refs: string[]) => Promise<Record<string, {
            configured: boolean;
            writable: boolean;
        }>>;
        set: (ref: string, value: string) => Promise<void>;
    };
    form: (namespace: string) => ConfigForm<VoiceSettingsValues>;
    ensure: () => Promise<void>;
    inherited: (namespace: string, base: unknown) => VoiceSettingsValues;
    audio: (volume: () => number) => CallAudio;
    pauseCalls: () => Promise<() => Promise<void>>;
    volume: SnapshotStore<{
        volume: number;
    }>;
}
/**
 * Create this client's persisted playback gain; Host and Session data are excluded.
 * @returns one store for the plugin's entire mounted lifetime.
 */
export declare function createVoiceVolume(): SnapshotStore<{
    volume: number;
}>;
/** One settings owner, shared by the General row and the root overlay. */
export declare class VoiceSettingsController {
    private readonly dependencies;
    /** Shared observable draft and operation state for the row and dialog. */
    readonly state: SnapshotStore<VoiceSettingsState>;
    private readonly lifetime;
    private panel;
    private form;
    private revision;
    private resetFields;
    private readonly tasks;
    private preview;
    private disposal;
    constructor(dependencies: VoiceSettingsDependencies);
    /**
     * Open a fresh draft without changing saved preferences.
     * @param example - locale-owned default preview text.
     */
    open(example: string): void;
    /** Keep a new secret only until Apply, Cancel, or disposal; saved values are never read. */
    editCredential(key: 'apiKey' | 'appId' | 'accessToken', value: string): void;
    /**
     * Stage one field; only Apply sends Host writes.
     * @param key - editable draft field.
     * @param value - next typed value.
     */
    edit<K extends keyof VoiceSettingsDraft>(key: K, value: VoiceSettingsDraft[K]): void;
    /**
     * Change only the text sent to the next preview request.
     * @param text - user-editable sample text, never a Session message.
     */
    example(text: string): void;
    /** Stage inherited profile values and unity device gain. */
    defaults(): void;
    /**
     * Read accepted detection settings for each incoming microphone frame.
     * @param initial - catalog settings retained by the current call.
     * @returns saved detection values; drafts never change capture.
     */
    detection(initial: Pick<VoiceSpeechCatalog, 'threshold' | 'minSpeechMs'>): Pick<VoiceSpeechCatalog, 'threshold' | 'minSpeechMs'>;
    /** Preview draft synthesis without acquiring a microphone or creating Session input. */
    play(): void;
    /**
     * Stop and join preview transport, playback and paused-call restoration.
     * @returns after preview resources are released.
     */
    stop(): Promise<void>;
    /**
     * Apply the staged Host fields atomically, then persist this client's volume.
     * @returns after acceptance or a visible failure.
     */
    apply(): Promise<void>;
    private save;
    /** Close and discard the draft, stopping preview without cancelling Agent work. */
    close(): void;
    private track;
    private untilAborted;
    /**
     * Abort and join the panel's own work before its Remote dependency is released.
     * @returns after all owner tasks and preview resources settle.
     */
    dispose(): Promise<void>;
}
