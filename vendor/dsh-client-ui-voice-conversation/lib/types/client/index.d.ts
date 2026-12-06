/** Optional voice-conversation Client entry. */
import type { Context } from '@deepseek-ai/cordis';
export { inject } from './mount.ts';
/**
 * Mount personal prompt settings before calls that use their Host registration.
 * @param ctx - Client runtime.
 * @returns joined disposer.
 */
export declare function apply(ctx: Context): Promise<() => Promise<void>>;
