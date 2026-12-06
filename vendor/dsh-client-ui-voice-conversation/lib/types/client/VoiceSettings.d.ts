/** Dedicated voice settings page in the settings navigation. */
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots';
import type { VoiceSettingsController, VoiceSettingsState } from './settings-controller.ts';
import { SETTINGS_NS } from './settings-locales.ts';
/** Commands and observable state owned by the dedicated settings section. */
export interface VoiceSettingsInjected {
    hooks: {
        voiceSettings: HostObservable<VoiceSettingsState>;
    };
    open: (example: string) => void;
    close: () => void;
    credential?: (key: 'apiKey' | 'appId' | 'accessToken', value: string) => void;
    edit: VoiceSettingsController['edit'];
    example: (text: string) => void;
    play: () => void;
    stop: () => Promise<void>;
    defaults: () => void;
    apply: () => Promise<void>;
}
type Locale = PropsLocale<typeof SETTINGS_NS>;
/** Localized settings section props. */
export type VoiceSettingsPageProps = Locale & InjectFace<VoiceSettingsInjected>;
/** Render voice preferences directly in the settings section; leaving stops previews. */
export declare function VoiceSettingsPage(props: VoiceSettingsPageProps): import("react").JSX.Element;
export {};
