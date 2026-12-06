import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client';
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol';
import type { PersonalAgentCatalog, PersonalAgentPreferences } from '@deepseek-ai/dsh-personal-agent/types';
/** Accepted rules remain separate from the editable draft and preview. */
export interface PersonalSettingsState {
    open: boolean;
    saved?: PersonalAgentPreferences;
    draft?: PersonalAgentPreferences;
    defaultCallPrompt?: string;
    busy: boolean;
    writable: boolean;
    dirty: boolean;
    failure?: 'loadError' | 'saveError' | 'conflict' | undefined;
}
/** Shared Host settings services used by this plugin-owned editor. */
export interface PersonalSettingsDependencies {
    catalog: (signal: AbortSignal) => Promise<RemoteResult<PersonalAgentCatalog>>;
    ensure: () => Promise<void>;
    form: (namespace: string) => ConfigForm<PersonalAgentPreferences>;
}
/** One page editor retains conflicting drafts until Cancel explicitly reloads saved rules. */
export declare class PersonalSettingsController {
    private readonly dependencies;
    /** Read-only previews use saved rules, never unsaved draft text. */
    readonly state: import("@deepseek-ai/dsh-client-store").SnapshotStore<PersonalSettingsState>;
    private readonly lifetime;
    private panel;
    private form;
    private unsubscribe;
    private revision;
    private saving;
    private readonly tasks;
    constructor(dependencies: PersonalSettingsDependencies);
    /** Open a fresh draft after any previous admitted save settles. */
    open(): void;
    private acceptSaved;
    /**
     * Stage one editable prompt without submitting a Host write.
     * @param field - ordinary or call-only prompt.
     * @param value - complete draft text, including line breaks.
     */
    edit(field: keyof PersonalAgentPreferences, value: string): void;
    /** Stage the built-in call instructions without changing saved rules or base instructions. */
    defaults(): void;
    /** Discard local edits and reload the latest accepted rules without saving. */
    cancel(): void;
    /**
     * Atomically save both prompt fields against the draft's original revision.
     * @returns after Host acceptance or a visible failure that retains the draft.
     */
    apply(): Promise<void>;
    /** Withdraw this page; admitted Host writes settle before the plugin is disposed. */
    close(): void;
    /**
     * Abort pending reads and join admitted writes.
     * @returns after all page-owned operations settle.
     */
    dispose(): Promise<void>;
    private untilAborted;
    private track;
}
