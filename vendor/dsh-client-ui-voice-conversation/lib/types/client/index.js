import contribution from '@deepseek-ai/dsh-voice-speech-doubao/remote';
import { mountVoiceConversation } from "./mount.js";
import { mountPersonalAgentSettings } from "./mount-personal.js";
export { inject } from "./mount.js";
/**
 * Mount personal prompt settings before calls that use their Host registration.
 * @param ctx - Client runtime.
 * @returns joined disposer.
 */
export async function apply(ctx) {
    const personal = await mountPersonalAgentSettings(ctx);
    let voice;
    try {
        voice = await mountVoiceConversation(ctx, contribution);
    }
    catch (error) {
        await personal();
        throw error;
    }
    return async () => { try {
        await voice();
    }
    finally {
        await personal();
    } };
}
