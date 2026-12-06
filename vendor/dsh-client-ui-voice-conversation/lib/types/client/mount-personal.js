import contribution from '@deepseek-ai/dsh-personal-agent/remote';
import { PersonalSettingsController } from "./personal-settings-controller.js";
import { PersonalAgentSettings } from "./PersonalAgentSettings.js";
import { PERSONAL_NS, personalEn, personalZh, personalJa, personalEs, personalFr, personalDe, personalRu, personalPt } from "./personal-locales.js";
function registerSettings(ctx) {
    const settings = new PersonalSettingsController({
        catalog: signal => ctx.remote.personalAgent.catalog(signal),
        ensure: () => ctx.configForms.describe().ensure(),
        form: namespace => ctx.configForms.get(namespace),
    });
    const actions = {
        hooks: { personalSettings: settings.state }, open: () => { settings.open(); }, close: () => { settings.close(); },
        edit: (field, value) => { settings.edit(field, value); }, defaults: () => { settings.defaults(); }, cancel: () => { settings.cancel(); }, apply: () => settings.apply(),
    };
    ctx.effect(() => ctx.locale.register(PERSONAL_NS, {
        en: personalEn, zh: personalZh, ja: personalJa, es: personalEs, fr: personalFr, de: personalDe, ru: personalRu, pt: personalPt,
    }));
    ctx.effect(() => () => settings.dispose());
    const t = ctx.locale.bind(PERSONAL_NS);
    ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section', id: 'personal-agent', order: 15, label: () => t('title'), locale: PERSONAL_NS, inject: () => actions,
    }, PersonalAgentSettings));
}
/**
 * Mount generated personal Agent methods and their independent settings section.
 * @param ctx - Client plugin owner; voice calls must be disposed before this mount.
 * @returns disposer that joins editor writes before withdrawing its Remote methods.
 */
export async function mountPersonalAgentSettings(ctx) {
    const remote = await ctx.remote.$mount(contribution);
    const ui = ctx.inject(['remote', 'remote.personalAgent', 'slots', 'locale', 'configForms'], registerSettings);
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
