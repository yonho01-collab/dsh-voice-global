/** Personal settings dictionary namespace. */
export declare const PERSONAL_NS = "voice-conversation.personal-agent";
/** English personal Agent page copy and key source. */
export declare const personalEn: {
    readonly title: "Voice call instructions";
    readonly description: "Set how the model speaks during voice calls.";
    readonly usage: "Start a voice call in any conversation. These rules apply only while the call is connected.";
    readonly basePrompt: "Base instructions";
    readonly baseHint: "Identity, communication style, and task handling. Active in both text and voice conversations.";
    readonly callPrompt: "Call instructions";
    readonly callHint: "Added during a voice call and removed after hanging up. Keep spoken answers brief and natural.";
    readonly defaults: "Restore defaults";
    readonly cancel: "Cancel";
    readonly save: "Save";
    readonly saving: "Saving…";
    readonly timing: "Saved changes apply to the next model request. A response already in progress keeps its current instructions.";
    readonly readonly: "Voice call instructions are read-only in this profile.";
    readonly loading: "Loading instructions…";
    readonly loadError: "Instructions could not be loaded. Leave this page and reopen it to retry.";
    readonly saveError: "Instructions were not saved. Your draft is preserved; check the connection and retry.";
    readonly conflict: "Saved instructions changed elsewhere. Your draft is preserved; choose Cancel to load the latest version before editing again.";
    readonly preview: "View active rules";
    readonly previewMode: "Conversation type";
    readonly textMode: "Text";
    readonly callMode: "Voice call";
    readonly savedRules: "Saved rules";
    readonly previewHint: "Shows saved custom instructions only. DSH tool instructions and live call status are added separately. Unsaved edits do not affect this preview.";
};
/** Chinese personal Agent page copy. */
export declare const personalZh: {
    title: string;
    description: string;
    usage: string;
    basePrompt: string;
    baseHint: string;
    callPrompt: string;
    callHint: string;
    defaults: string;
    cancel: string;
    save: string;
    saving: string;
    timing: string;
    readonly: string;
    loading: string;
    loadError: string;
    saveError: string;
    conflict: string;
    preview: string;
    previewMode: string;
    textMode: string;
    callMode: string;
    savedRules: string;
    previewHint: string;
};
/** Japanese personal Agent page copy. */
export declare const personalJa: {
    title: string;
    description: string;
    usage: string;
    basePrompt: string;
    baseHint: string;
    callPrompt: string;
    callHint: string;
    defaults: string;
    cancel: string;
    save: string;
    saving: string;
    timing: string;
    readonly: string;
    loading: string;
    loadError: string;
    saveError: string;
    conflict: string;
    preview: string;
    previewMode: string;
    textMode: string;
    callMode: string;
    savedRules: string;
    previewHint: string;
};
/** Spanish personal Agent page copy. */
export declare const personalEs: {
    title: string;
    description: string;
    usage: string;
    basePrompt: string;
    baseHint: string;
    callPrompt: string;
    callHint: string;
    defaults: string;
    cancel: string;
    save: string;
    saving: string;
    timing: string;
    readonly: string;
    loading: string;
    loadError: string;
    saveError: string;
    conflict: string;
    preview: string;
    previewMode: string;
    textMode: string;
    callMode: string;
    savedRules: string;
    previewHint: string;
};
/** French personal Agent page copy. */
export declare const personalFr: {
    title: string;
    description: string;
    usage: string;
    basePrompt: string;
    baseHint: string;
    callPrompt: string;
    callHint: string;
    defaults: string;
    cancel: string;
    save: string;
    saving: string;
    timing: string;
    readonly: string;
    loading: string;
    loadError: string;
    saveError: string;
    conflict: string;
    preview: string;
    previewMode: string;
    textMode: string;
    callMode: string;
    savedRules: string;
    previewHint: string;
};
/** German personal Agent page copy. */
export declare const personalDe: {
    title: string;
    description: string;
    usage: string;
    basePrompt: string;
    baseHint: string;
    callPrompt: string;
    callHint: string;
    defaults: string;
    cancel: string;
    save: string;
    saving: string;
    timing: string;
    readonly: string;
    loading: string;
    loadError: string;
    saveError: string;
    conflict: string;
    preview: string;
    previewMode: string;
    textMode: string;
    callMode: string;
    savedRules: string;
    previewHint: string;
};
/** Russian personal Agent page copy. */
export declare const personalRu: {
    title: string;
    description: string;
    usage: string;
    basePrompt: string;
    baseHint: string;
    callPrompt: string;
    callHint: string;
    defaults: string;
    cancel: string;
    save: string;
    saving: string;
    timing: string;
    readonly: string;
    loading: string;
    loadError: string;
    saveError: string;
    conflict: string;
    preview: string;
    previewMode: string;
    textMode: string;
    callMode: string;
    savedRules: string;
    previewHint: string;
};
/** Portuguese personal Agent page copy. */
export declare const personalPt: {
    title: string;
    description: string;
    usage: string;
    basePrompt: string;
    baseHint: string;
    callPrompt: string;
    callHint: string;
    defaults: string;
    cancel: string;
    save: string;
    saving: string;
    timing: string;
    readonly: string;
    loading: string;
    loadError: string;
    saveError: string;
    conflict: string;
    preview: string;
    previewMode: string;
    textMode: string;
    callMode: string;
    savedRules: string;
    previewHint: string;
};
declare module '@deepseek-ai/dsh-client-ui-slots' {
    interface LocaleNamespaceMap {
        /** Personal Agent prompts and settings recovery. */
        'voice-conversation.personal-agent': keyof typeof personalEn;
    }
}
