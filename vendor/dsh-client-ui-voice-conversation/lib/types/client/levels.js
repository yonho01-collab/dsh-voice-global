const listeners = new Map();
/** Subscribe a mounted call visual to its own microphone. */
export function subscribeVoiceLevel(id, listener) {
    const set = listeners.get(id) ?? new Set();
    listeners.set(id, set);
    set.add(listener);
    return () => { set.delete(listener); if (!set.size)
        listeners.delete(id); };
}
/** Publish a bounded RMS level to this Session's visible call. */
export function publishVoiceLevel(id, level) {
    for (const listener of listeners.get(id) ?? [])
        listener(level);
}
