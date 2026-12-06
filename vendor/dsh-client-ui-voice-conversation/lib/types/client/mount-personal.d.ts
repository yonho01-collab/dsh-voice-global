/** Personal Agent settings own their Remote mount, editor lifetime and settings navigation. */
import type { Context } from '@deepseek-ai/cordis';
/**
 * Mount generated personal Agent methods and their independent settings section.
 * @param ctx - Client plugin owner; voice calls must be disposed before this mount.
 * @returns disposer that joins editor writes before withdrawing its Remote methods.
 */
export declare function mountPersonalAgentSettings(ctx: Context): Promise<() => Promise<void>>;
