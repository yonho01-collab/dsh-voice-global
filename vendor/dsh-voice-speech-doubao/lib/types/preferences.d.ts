import type { VoicePreferences, VoiceSpeaker, VoiceStyle } from './types.ts';
/**
 * Describe compatible built-in speakers and the deployment's own selected speaker.
 * @param configuredSpeaker - saved custom speaker, when outside the verified presets.
 * @returns detached choices; unverified speakers expose natural delivery only.
 */
export declare function voiceSpeakers(configuredSpeaker: string): VoiceSpeaker[];
/**
 * Validate complete preferences and the selected speaker's instruction capability.
 * @param value - preview JSON or resolved saved preferences.
 * @param configuredSpeaker - deployment-owned custom speaker admitted alongside presets.
 * @returns detached validated preferences; incompatible styles or unknown speakers throw.
 */
export declare function voicePreferences(value: unknown, configuredSpeaker: string): VoicePreferences;
/**
 * Resolve a fixed instruction preset without modifying the text to be spoken.
 * @param style - validated speaker-compatible style.
 * @returns no instruction for natural delivery, otherwise the provider's first context instruction.
 */
export declare function voiceInstruction(style: VoiceStyle): string | undefined;
