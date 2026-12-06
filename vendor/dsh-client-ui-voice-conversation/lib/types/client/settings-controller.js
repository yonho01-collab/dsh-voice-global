/** Draft voice preferences, local volume, and one independently cancellable preview. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store';
function gain(value) { return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1; }
/**
 * Create this client's persisted playback gain; Host and Session data are excluded.
 * @returns one store for the plugin's entire mounted lifetime.
 */
export function createVoiceVolume() {
    const store = createSnapshotStore({ volume: 1 }, { persist: { name: 'dsh.voice-conversation.volume.v1' } });
    store.set({ volume: gain(store.getSnapshot().volume) });
    return store;
}
/** One settings owner, shared by the General row and the root overlay. */
export class VoiceSettingsController {
    dependencies;
    /** Shared observable draft and operation state for the row and dialog. */
    state = createSnapshotStore({ open: false, example: '', busy: false, preview: false, writable: false });
    lifetime = new AbortController();
    panel = new AbortController();
    form;
    revision;
    resetFields = false;
    tasks = new Set();
    preview;
    disposal;
    constructor(dependencies) {
        this.dependencies = dependencies;
    }
    /**
     * Open a fresh draft without changing saved preferences.
     * @param example - locale-owned default preview text.
     */
    open(example) {
        if (this.lifetime.signal.aborted || this.state.getSnapshot().open)
            return;
        this.panel = new AbortController();
        this.resetFields = false;
        this.state.set({ open: true, example, busy: false, preview: this.preview !== undefined, writable: false });
        const signal = AbortSignal.any([this.panel.signal, this.lifetime.signal]);
        void this.track((async () => {
            try {
                const result = await this.untilAborted(this.dependencies.remote.catalog(signal), signal);
                if (!result.ok)
                    throw result.error;
                await this.untilAborted(this.dependencies.ensure(), signal);
                if (signal.aborted)
                    return;
                const catalog = result.value;
                let credentials;
                if (catalog.credentialRefs && this.dependencies.credentials) {
                    const refs = catalog.credentialRefs;
                    const infos = await this.untilAborted(this.dependencies.credentials.describe(Object.values(refs)), signal);
                    credentials = {
                        apiKey: { ref: refs.apiKey, ...infos[refs.apiKey] },
                        appId: { ref: refs.appId, ...infos[refs.appId] },
                        accessToken: { ref: refs.accessToken, ...infos[refs.accessToken] },
                    };
                }
                this.form = catalog.settingsNamespace === undefined ? undefined : this.dependencies.form(catalog.settingsNamespace);
                const saved = this.form?.getSnapshot();
                this.revision = saved?.revision;
                const values = saved?.status === 'ready' && saved.value !== undefined ? saved.value : { asrProvider: catalog.asrProvider, ttsProvider: catalog.ttsProvider, deepseekSpeaker: catalog.deepseekSpeaker, ...catalog.voice, threshold: catalog.threshold, minSpeechMs: catalog.minSpeechMs };
                this.state.update((state) => {
                    state.credentials = credentials;
                    state.credentialDraft = {};
                    state.catalog = catalog;
                    state.draft = { ...values, volume: gain(this.dependencies.volume.getSnapshot().volume) };
                    state.writable = saved?.status === 'ready' && saved.writable;
                });
            }
            catch (_error) {
                if (!signal.aborted)
                    this.state.update((state) => { state.failure = 'loadError'; });
            }
        })());
    }
    /** Keep a new secret only until Apply, Cancel, or disposal; saved values are never read. */
    editCredential(key, value) {
        if (this.state.getSnapshot().busy)
            return;
        this.state.update(state => { state.credentialDraft ??= {}; state.credentialDraft[key] = value; });
    }
    /**
     * Stage one field; only Apply sends Host writes.
     * @param key - editable draft field.
     * @param value - next typed value.
     */
    edit(key, value) {
        if (this.state.getSnapshot().busy)
            return;
        this.resetFields = false;
        this.state.update((state) => {
            if (!state.draft)
                return;
            state.draft[key] = value;
            if (key === 'speaker') {
                const speaker = state.catalog?.voices.find(voice => voice.speaker === value);
                if (speaker && !speaker.styles.includes(state.draft.style))
                    state.draft.style = 'natural';
            }
            state.failure = undefined;
        });
    }
    /**
     * Change only the text sent to the next preview request.
     * @param text - user-editable sample text, never a Session message.
     */
    example(text) { this.state.update((state) => { state.example = text; }); }
    /** Stage inherited profile values and unity device gain. */
    defaults() {
        const current = this.state.getSnapshot(), namespace = current.catalog?.settingsNamespace;
        if (!this.form || namespace === undefined || current.busy)
            return;
        try {
            const base = this.dependencies.inherited(namespace, this.form.getSnapshot().base);
            this.resetFields = true;
            this.state.update((state) => { state.draft = { ...base, volume: 1 }; state.failure = undefined; });
        }
        catch (_error) {
            this.state.update((state) => { state.failure = 'loadError'; });
        }
    }
    /**
     * Read accepted detection settings for each incoming microphone frame.
     * @param initial - catalog settings retained by the current call.
     * @returns saved detection values; drafts never change capture.
     */
    detection(initial) {
        const saved = this.form?.getSnapshot().value;
        return saved === undefined ? initial : { threshold: saved.threshold, minSpeechMs: saved.minSpeechMs };
    }
    /** Preview draft synthesis without acquiring a microphone or creating Session input. */
    play() {
        const state = this.state.getSnapshot();
        if (!state.open || !state.draft || !state.catalog || this.preview || state.busy || !state.example.trim())
            return;
        const abort = new AbortController(), signal = AbortSignal.any([abort.signal, this.panel.signal, this.lifetime.signal]);
        const audio = this.dependencies.audio(() => gain(this.state.getSnapshot().draft?.volume ?? 1));
        const sampleRate = state.catalog.sampleRate;
        const activation = audio.activate();
        const pausing = this.dependencies.pauseCalls();
        const starting = Promise.all([activation, pausing]);
        const voice = {
            speaker: state.draft.speaker, speechRate: state.draft.speechRate, pitch: state.draft.pitch, style: state.draft.style,
        };
        this.state.update((next) => { next.preview = true; next.failure = undefined; });
        const done = this.track((async () => {
            let resume;
            let stream;
            try {
                const started = await this.untilAborted(starting, signal);
                resume = started[1];
                signal.throwIfAborted();
                stream = this.dependencies.remote.synthesize({ text: state.example.trim(), voice, deepseekSpeaker: state.draft?.deepseekSpeaker }, signal);
                for await (const chunk of stream) {
                    signal.throwIfAborted();
                    audio.append(chunk.audio, chunk.sampleRate ?? sampleRate);
                }
                await audio.drain();
            }
            catch (_error) {
                if (!signal.aborted)
                    this.state.update((next) => { next.failure = 'previewError'; });
            }
            finally {
                stream?.dispose();
                try {
                    if (!resume) {
                        try {
                            resume = await pausing;
                        }
                        catch (_pauseFailure) { /* A failed pause restores its other calls. */ }
                    }
                    try {
                        await audio.dispose();
                    }
                    finally {
                        await resume?.();
                    }
                }
                catch (_cleanupFailure) {
                    if (!signal.aborted)
                        this.state.update((next) => { next.failure = 'previewError'; });
                }
                this.preview = undefined;
                if (!this.lifetime.signal.aborted)
                    this.state.update((next) => { next.preview = false; });
            }
        })());
        this.preview = { abort, audio, done };
    }
    /**
     * Stop and join preview transport, playback and paused-call restoration.
     * @returns after preview resources are released.
     */
    async stop() {
        const preview = this.preview;
        if (!preview)
            return;
        preview.abort.abort();
        await Promise.allSettled([preview.audio.dispose(), preview.done]);
    }
    /**
     * Apply the staged Host fields atomically, then persist this client's volume.
     * @returns after acceptance or a visible failure.
     */
    apply() { return this.track(this.save()); }
    async save() {
        const current = this.state.getSnapshot(), draft = current.draft, form = this.form;
        if (!draft || !form || current.busy || !current.writable)
            return;
        this.state.update((state) => { state.busy = true; state.failure = undefined; });
        try {
            await this.stop();
            this.lifetime.signal.throwIfAborted();
            if (current.credentialDraft && current.credentials && this.dependencies.credentials) {
                for (const key of ['apiKey', 'appId', 'accessToken']) {
                    const value = current.credentialDraft[key]?.trim();
                    if (!value)
                        continue;
                    const info = current.credentials[key];
                    if (!info.writable)
                        throw new Error('Speech credential is read-only');
                    await this.dependencies.credentials.set(info.ref, value);
                    this.state.update(state => {
                        if (state.credentials)
                            state.credentials[key].configured = true;
                        if (state.credentialDraft)
                            delete state.credentialDraft[key];
                    });
                }
            }
            const fields = ['speaker', 'speechRate', 'pitch', 'style', 'threshold', 'minSpeechMs', 'asrProvider', 'ttsProvider', 'deepseekSpeaker'];
            const accepted = await form.mutate(fields.flatMap(field => this.resetFields
                ? [{ op: 'unset', path: [field] }]
                : draft[field] === undefined ? [] : [{ op: 'set', path: [field], value: draft[field] }]), this.revision);
            if (this.lifetime.signal.aborted)
                return;
            if (!accepted)
                throw new Error('Voice preferences were refused');
            this.dependencies.volume.set({ volume: gain(draft.volume) });
            this.panel.abort();
            this.state.update((state) => { state.open = false; state.credentialDraft = {}; });
        }
        catch (_error) {
            if (!this.lifetime.signal.aborted)
                this.state.update((state) => { state.failure = 'saveError'; });
        }
        finally {
            if (!this.lifetime.signal.aborted)
                this.state.update((state) => { state.busy = false; });
        }
    }
    /** Close and discard the draft, stopping preview without cancelling Agent work. */
    close() {
        if (this.state.getSnapshot().busy)
            return;
        this.panel.abort();
        this.state.update((state) => { state.open = false; state.credentialDraft = {}; });
        void this.track(this.stop());
    }
    track(task) {
        this.tasks.add(task);
        void task.finally(() => { this.tasks.delete(task); }).catch(() => { });
        return task;
    }
    untilAborted(task, signal) {
        return new Promise((resolve, reject) => {
            const abort = () => { reject(new DOMException('Voice settings closed', 'AbortError')); };
            signal.addEventListener('abort', abort, { once: true });
            void task.then((value) => {
                signal.removeEventListener('abort', abort);
                if (!signal.aborted)
                    resolve(value);
            }, (error) => {
                signal.removeEventListener('abort', abort);
                reject(error instanceof Error ? error : new Error('Voice settings failed', { cause: error }));
            });
            if (signal.aborted)
                abort();
        });
    }
    /**
     * Abort and join the panel's own work before its Remote dependency is released.
     * @returns after all owner tasks and preview resources settle.
     */
    dispose() {
        this.disposal ??= (async () => {
            this.lifetime.abort();
            this.panel.abort();
            this.state.update(state => { state.credentialDraft = {}; });
            await this.stop();
            await Promise.allSettled([...this.tasks]);
        })();
        return this.disposal;
    }
}
