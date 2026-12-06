/** Revision-fenced drafts for the personal Agent's ordinary and call instructions. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store';
function preferences(values) {
    return { basePrompt: values.basePrompt, callPrompt: values.callPrompt };
}
function equal(left, right) {
    return left.basePrompt === right.basePrompt && left.callPrompt === right.callPrompt;
}
/** One page editor retains conflicting drafts until Cancel explicitly reloads saved rules. */
export class PersonalSettingsController {
    dependencies;
    /** Read-only previews use saved rules, never unsaved draft text. */
    state = createSnapshotStore({ open: false, busy: false, writable: false, dirty: false });
    lifetime = new AbortController();
    panel = new AbortController();
    form;
    unsubscribe = () => { };
    revision;
    saving;
    tasks = new Set();
    constructor(dependencies) {
        this.dependencies = dependencies;
    }
    /** Open a fresh draft after any previous admitted save settles. */
    open() {
        if (this.lifetime.signal.aborted || this.state.getSnapshot().open)
            return;
        this.panel = new AbortController();
        const signal = AbortSignal.any([this.panel.signal, this.lifetime.signal]);
        this.state.set({ open: true, busy: false, writable: false, dirty: false });
        void this.track((async () => {
            try {
                await this.untilAborted(this.saving ?? Promise.resolve(), signal);
                const result = await this.untilAborted(this.dependencies.catalog(signal), signal);
                if (!result.ok)
                    throw result.error;
                await this.untilAborted(this.dependencies.ensure(), signal);
                if (signal.aborted)
                    return;
                const catalog = result.value;
                this.form = catalog.settingsNamespace === undefined ? undefined : this.dependencies.form(catalog.settingsNamespace);
                const snapshot = this.form?.getSnapshot();
                const saved = preferences(snapshot?.value ?? catalog);
                this.revision = snapshot?.revision;
                this.state.set({ open: true, saved, draft: { ...saved }, defaultCallPrompt: catalog.defaultCallPrompt, busy: false,
                    writable: snapshot?.status === 'ready' && snapshot.writable, dirty: false });
                if (this.form)
                    this.unsubscribe = this.form.subscribe(() => { this.acceptSaved(); });
            }
            catch (_error) {
                if (!signal.aborted)
                    this.state.update((state) => { state.failure = 'loadError'; });
            }
        })());
    }
    acceptSaved() {
        const snapshot = this.form?.getSnapshot(), current = this.state.getSnapshot();
        if (!current.open || this.lifetime.signal.aborted || !snapshot)
            return;
        this.state.update((state) => {
            state.writable = snapshot.status === 'ready' && snapshot.writable;
            if (snapshot.value === undefined)
                return;
            state.saved = preferences(snapshot.value);
            if (!state.dirty) {
                state.draft = { ...state.saved };
                this.revision = snapshot.revision;
            }
            else if (snapshot.revision !== this.revision && !state.busy)
                state.failure = 'conflict';
        });
    }
    /**
     * Stage one editable prompt without submitting a Host write.
     * @param field - ordinary or call-only prompt.
     * @param value - complete draft text, including line breaks.
     */
    edit(field, value) {
        const current = this.state.getSnapshot();
        if (current.busy || !current.writable || !current.draft)
            return;
        this.state.update((state) => {
            state.draft = { ...state.draft, [field]: value };
            state.dirty = state.saved === undefined || !equal(state.draft, state.saved);
            if (state.failure !== 'conflict')
                state.failure = undefined;
        });
    }
    /** Stage the built-in call instructions without changing saved rules or base instructions. */
    defaults() {
        const prompt = this.state.getSnapshot().defaultCallPrompt;
        if (prompt !== undefined)
            this.edit('callPrompt', prompt);
    }
    /** Discard local edits and reload the latest accepted rules without saving. */
    cancel() {
        if (this.state.getSnapshot().busy)
            return;
        const snapshot = this.form?.getSnapshot(), saved = snapshot?.value ?? this.state.getSnapshot().saved;
        if (!saved)
            return;
        this.revision = snapshot?.revision;
        this.state.update((state) => { state.saved = preferences(saved); state.draft = preferences(saved); state.dirty = false; state.failure = undefined; });
    }
    /**
     * Atomically save both prompt fields against the draft's original revision.
     * @returns after Host acceptance or a visible failure that retains the draft.
     */
    apply() {
        if (this.saving)
            return this.saving;
        const current = this.state.getSnapshot(), form = this.form, draft = current.draft;
        if (!current.open || !form || !draft || !current.writable || !current.dirty || this.lifetime.signal.aborted)
            return Promise.resolve();
        const signal = this.panel.signal;
        this.state.update((state) => { state.busy = true; state.failure = undefined; });
        const saving = this.track((async () => {
            try {
                const accepted = await form.mutate([
                    { op: 'set', path: ['basePrompt'], value: draft.basePrompt },
                    { op: 'set', path: ['callPrompt'], value: draft.callPrompt },
                ], this.revision);
                if (signal.aborted || this.lifetime.signal.aborted)
                    return;
                if (!accepted) {
                    this.state.update((state) => { state.failure = form.getSnapshot().revision !== this.revision ? 'conflict' : 'saveError'; });
                    return;
                }
                const snapshot = form.getSnapshot();
                this.revision = snapshot.revision;
                const saved = preferences(snapshot.value ?? draft);
                this.state.update((state) => { state.saved = saved; state.draft = { ...saved }; state.dirty = false; });
            }
            catch (_error) {
                if (!signal.aborted && !this.lifetime.signal.aborted)
                    this.state.update((state) => { state.failure = 'saveError'; });
            }
            finally {
                this.saving = undefined;
                if (!signal.aborted && !this.lifetime.signal.aborted)
                    this.state.update((state) => { state.busy = false; });
            }
        })());
        this.saving = saving;
        return saving;
    }
    /** Withdraw this page; admitted Host writes settle before the plugin is disposed. */
    close() {
        this.panel.abort();
        this.unsubscribe();
        this.unsubscribe = () => { };
        this.form = undefined;
        if (!this.lifetime.signal.aborted)
            this.state.set({ open: false, busy: false, writable: false, dirty: false });
    }
    /**
     * Abort pending reads and join admitted writes.
     * @returns after all page-owned operations settle.
     */
    async dispose() {
        this.close();
        this.lifetime.abort();
        await Promise.allSettled([...this.tasks]);
    }
    async untilAborted(task, signal) {
        signal.throwIfAborted();
        const abort = Promise.withResolvers();
        const cancel = () => { abort.reject(signal.reason); };
        signal.addEventListener('abort', cancel, { once: true });
        try {
            return await Promise.race([task, abort.promise]);
        }
        finally {
            signal.removeEventListener('abort', cancel);
        }
    }
    track(task) {
        this.tasks.add(task);
        void task.finally(() => { this.tasks.delete(task); }).catch(() => { });
        return task;
    }
}
