import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots';
import type { PersonalSettingsController, PersonalSettingsState } from './personal-settings-controller.ts';
import { PERSONAL_NS } from './personal-locales.ts';
/** The page receives only its own observable state and narrow editor commands. */
export interface PersonalAgentSettingsInjected {
    hooks: {
        personalSettings: HostObservable<PersonalSettingsState>;
    };
    open: () => void;
    close: () => void;
    edit: PersonalSettingsController['edit'];
    defaults: () => void;
    cancel: () => void;
    apply: () => Promise<void>;
}
/** Localized page props from its settings contribution. */
export type PersonalAgentSettingsProps = PropsLocale<typeof PERSONAL_NS> & InjectFace<PersonalAgentSettingsInjected>;
/**
 * Render the two prompt layers without applying unsaved drafts to the Agent.
 * @param props - bound editor state, commands and locale.
 * @returns one personal Agent settings page.
 */
export declare function PersonalAgentSettings({ open, close, edit, defaults, cancel, apply, usePersonalSettings, t }: PersonalAgentSettingsProps): import("react").JSX.Element;
