import { createSnapshotStore } from '@deepseek-ai/dsh-client-store';
import { publishVoiceLevel } from "./levels.js";
import { BrowserCallAudio } from "./audio.js";
import { VoiceCall } from "./call.js";
import { VoiceConversation } from "./VoiceConversation.js";
import { NS, en, zh, ja, es, fr, de, ru, pt } from "./locales.js";
import { VoiceSettingsController, createVoiceVolume } from "./settings-controller.js";
import { VoiceSettingsPage } from "./VoiceSettings.js";
import { SETTINGS_NS, settingsEn, settingsZh, settingsJa, settingsEs, settingsFr, settingsDe, settingsRu, settingsPt } from "./settings-locales.js";
/** Dependencies used when mounting the generated namespace and call UI. */
export const inject = ['remote', 'slots', 'locale', 'sessions', 'configForms', 'settingsSchema'];
function registerUi(ctx) {
    ctx.effect(() => ctx.locale.register(NS, { en, zh, ja, es, fr, de, ru, pt }));
    const calls = new Map();
    const volume = createVoiceVolume();
    const settings = new VoiceSettingsController({
        remote: ctx.remote.voiceSpeech,
        credentials: {
            describe: async (refs) => { const response = await ctx.remote.credentials.describe(refs); if (!response.ok)
                throw new Error('Credential status unavailable'); return response.value; },
            set: async (ref, value) => { const response = await ctx.remote.credentials.set(ref, value); if (!response.ok)
                throw new Error('Credential could not be saved'); },
        },
        form: namespace => ctx.configForms.get(namespace),
        ensure: () => ctx.configForms.describe().ensure(),
        inherited: (namespace, base) => {
            const view = ctx.configForms.describe().getSnapshot().view?.namespaces.find(item => item.ns === namespace);
            if (!view)
                throw new Error('Voice settings are unavailable');
            return ctx.settingsSchema.rehydrate(view.schema)(base);
        },
        volume,
        audio: gain => new BrowserCallAudio(gain),
        pauseCalls: async () => {
            const resumes = await Promise.allSettled([...calls.values()].map(call => call.pauseForPreview()));
            const resume = async () => {
                const settled = await Promise.allSettled(resumes.flatMap(result => result.status === 'fulfilled' ? [result.value()] : []));
                if (settled.some(result => result.status === 'rejected'))
                    throw new Error('Voice call could not resume');
            };
            if (resumes.some(result => result.status === 'rejected')) {
                await resume();
                throw new Error('Voice call could not pause');
            }
            return resume;
        },
    });
    const settingsActions = {
        hooks: { voiceSettings: settings.state }, open: (example) => { settings.open(example); }, close: () => { settings.close(); },
        edit: (key, value) => { settings.edit(key, value); }, credential: (key, value) => { settings.editCredential(key, value); }, example: (text) => { settings.example(text); },
        play: () => { settings.play(); }, stop: () => settings.stop(), defaults: () => { settings.defaults(); }, apply: () => settings.apply(),
    };
    ctx.effect(() => ctx.locale.register(SETTINGS_NS, {
        en: settingsEn, zh: settingsZh, ja: settingsJa, es: settingsEs, fr: settingsFr, de: settingsDe, ru: settingsRu, pt: settingsPt,
    }));
    const settingsT = ctx.locale.bind(SETTINGS_NS);
    ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section', id: 'voice-conversation', order: 16, label: () => settingsT('title'), locale: SETTINGS_NS, inject: () => settingsActions,
    }, VoiceSettingsPage));
    const state = createSnapshotStore(new Map());
    const closing = new Set();
    let disposed = false;
    const publish = (id, next) => { state.set(new Map(state.getSnapshot()).set(id, next)); };
    const end = (id) => {
        const call = calls.get(id);
        if (!call)
            return;
        const task = call.dispose().catch(() => { publish(id, { phase: 'error', failure: 'microphone' }); });
        closing.add(task);
        void task.finally(() => { closing.delete(task); });
    };
    const actions = {
        hooks: { voiceCalls: state },
        hangup: end,
        start: (id) => {
            if (disposed || calls.has(id))
                return;
            const reference = ctx.sessions.retain(id, { source: 'voiceConversation' });
            const audio = new BrowserCallAudio(() => volume.getSnapshot().volume, level => publishVoiceLevel(id, level));
            const call = new VoiceCall(reference.binding, ctx.remote.voiceSpeech, ctx.remote.personalAgent, audio, (next) => { publish(id, next); }, () => {
                if (calls.get(id) === call)
                    calls.delete(id);
                reference.release();
            }, reference.ready, initial => settings.detection(initial));
            calls.set(id, call);
            void call.setBackgrounded(document.hidden);
            void call.start();
        },
    };
    const synchronizeVisibility = () => {
        const hidden = document.hidden;
        void Promise.allSettled([...calls.values()].map(call => call.setBackgrounded(hidden)));
    };
    document.addEventListener('visibilitychange', synchronizeVisibility);
    ctx.effect(() => async () => {
        disposed = true;
        document.removeEventListener('visibilitychange', synchronizeVisibility);
        await Promise.allSettled([settings.dispose(), ...[...calls.values()].map(call => call.dispose())]);
        await Promise.allSettled([...closing]);
    });
    ctx.slots.inject('conversation.input.activity', () => ctx.slots.register({
        name: 'conversation.input.activity', locale: NS, inject: () => actions,
    }, VoiceConversation));
}
/**
 * Mount optional Remote and UI.
 * @param ctx - Client owner.
 * @param contribution - generated speech definitions.
 * @returns joined disposer.
 */
export async function mountVoiceConversation(ctx, contribution) {
    const remote = await ctx.remote.$mount(contribution);
    const ui = ctx.inject(['remote', 'remote.voiceSpeech', 'remote.personalAgent', 'remote.credentials', 'slots', 'locale', 'sessions', 'configForms', 'settingsSchema'], registerUi);
    try {
        await ui;
    }
    catch (error) {
        await ui.dispose();
        await remote();
        throw error;
    }
    return async () => { await ui.dispose(); await remote(); };
}
