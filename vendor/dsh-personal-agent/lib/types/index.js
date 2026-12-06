var __runInitializers = (this && this.__runInitializers) || function (thisArg, initializers, value) {
    var useValue = arguments.length > 2;
    for (var i = 0; i < initializers.length; i++) {
        value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
    }
    return useValue ? value : void 0;
};
var __esDecorate = (this && this.__esDecorate) || function (ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
    function accept(f) { if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected"); return f; }
    var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
    var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
    var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
    var _, done = false;
    for (var i = decorators.length - 1; i >= 0; i--) {
        var context = {};
        for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
        for (var p in contextIn.access) context.access[p] = contextIn.access[p];
        context.addInitializer = function (f) { if (done) throw new TypeError("Cannot add initializers after decoration has completed"); extraInitializers.push(accept(f || null)); };
        var result = (0, decorators[i])(kind === "accessor" ? { get: descriptor.get, set: descriptor.set } : descriptor[key], context);
        if (kind === "accessor") {
            if (result === void 0) continue;
            if (result === null || typeof result !== "object") throw new TypeError("Object expected");
            if (_ = accept(result.get)) descriptor.get = _;
            if (_ = accept(result.set)) descriptor.set = _;
            if (_ = accept(result.init)) initializers.unshift(_);
        }
        else if (_ = accept(result)) {
            if (kind === "field") initializers.unshift(_);
            else descriptor[key] = _;
        }
    }
    if (target) Object.defineProperty(target, contextIn.name, descriptor);
    done = true;
};
/** Session-bound call guidance; legacy service identity is retained for installed clients. */
import { Context } from '@deepseek-ai/cordis';
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import z from '@deepseek-ai/schemastery';
/** Built-in call guidance, independent of saved user overrides. */
const DEFAULT_CALL_PROMPT = '用户正在通过实时语音与你交谈。先直接回答核心问题，默认每次说 1–3 句，尽量控制在 100 字以内。使用自然口语，避免标题、表格和长列表。复杂问题先讲关键结论，用户要求展开时再详细解释。执行任务时简短说明进展，完成后报告结果。代码、长路径和详细资料留在文字中，不逐字朗读。';
let PersonalAgent = (() => {
    let _classSuper = TypertRemoteService;
    let _instanceExtraInitializers = [];
    let _catalog_decorators;
    let _call_decorators;
    return class PersonalAgent extends _classSuper {
        static {
            const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
            _catalog_decorators = [Remote];
            _call_decorators = [Remote({ mode: 'stream', resources: { session: (sessionId) => sessionId } })];
            __esDecorate(this, null, _catalog_decorators, { kind: "method", name: "catalog", static: false, private: false, access: { has: obj => "catalog" in obj, get: obj => obj.catalog }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _call_decorators, { kind: "method", name: "call", static: false, private: false, access: { has: obj => "call" in obj, get: obj => obj.call }, metadata: _metadata }, null, _instanceExtraInitializers);
            if (_metadata) Object.defineProperty(this, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
        }
        config = __runInitializers(this, _instanceExtraInitializers);
        static inject = ['sessions', 'systemPrompt', 'typert'];
        static Config = z.object({
            basePreset: z.string().min(1).default('standard'),
            basePrompt: z.string().min(1).default('你是用户的语音通话助手，协助处理日常事务、学习讨论、资料整理和具体任务。先理解用户的目标，直接回答核心问题，使用自然、清晰的中文。简单问题简短回答；复杂问题先给结论，再按需要展开。执行任务时沿用当前会话的工具和权限，简短说明必要进展，并在完成后报告实际结果；未完成或不确定的事情如实说明。尊重用户明确表达的偏好，不反复确认已经授权的常规步骤。').volatile(),
            callPrompt: z.string().min(1).default(DEFAULT_CALL_PROMPT).volatile(),
        });
        lifetime = new AbortController();
        calls = new Map();
        settingsNamespace;
        constructor(ctx, config) {
            super(ctx, 'personalAgent');
            this.config = config;
            this.settingsNamespace = ctx.fiber.entry?.options.id;
            ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)); });
            ctx.effect(() => ctx.systemPrompt.context({
                name: 'personal-agent:channel', order: 1000, required: true, interpolate: false,
                text: ({ agent }) => {
                    if (agent === undefined)
                        return '';
                    const session = agent.session;
                    if (!this.calls.has(session.id))
                        return '当前交流方式：文字。之前的语音通话状态和仅限通话的表达要求已结束；按当前用户请求决定回答长度。';
                    return `当前交流方式：实时语音通话。以下表达要求仅在当前通话期间生效。\n\n${config.callPrompt.get()}`;
                },
            }));
            ctx.on('session/disposed', (session) => {
                for (const lease of [...this.calls.get(session.id) ?? []])
                    lease.release();
            });
            ctx.effect(() => () => { this.lifetime.abort(); });
        }
        /**
         * Read saved guidance and its configuration namespace without starting a conversation.
         * @param signal - request cancellation.
         * @returns saved prompts and the addressable settings entry, when present.
         */
        catalog(signal) {
            signal.throwIfAborted();
            this.lifetime.signal.throwIfAborted();
            return { basePrompt: this.config.basePrompt.get(), callPrompt: this.config.callPrompt.get(), defaultCallPrompt: DEFAULT_CALL_PROMPT,
                ...(this.settingsNamespace === undefined ? {} : { settingsNamespace: this.settingsNamespace }) };
        }
        /**
         * Hold voice context until the caller disconnects, the Session closes, or this service unloads.
         * @param sessionId - existing live Session whose next request receives the voice state.
         * @param signal - call lifetime; cancellation synchronously withdraws this registration.
         * @returns one acknowledgement after registration; closing the stream withdraws only its own call.
         */
        async *call(sessionId, signal) {
            signal.throwIfAborted();
            this.lifetime.signal.throwIfAborted();
            const session = this.ctx.sessions.get(sessionId);
            if (session === undefined)
                throw new RemoteError('personal-agent/session-unavailable', 'Reopen the conversation before starting a voice call.', { sessionId });
            const stopped = Promise.withResolvers();
            const lifetime = AbortSignal.any([signal, this.lifetime.signal]);
            const leases = this.calls.get(sessionId) ?? new Set();
            const lease = { release: () => {
                    if (!leases.delete(lease))
                        return;
                    if (leases.size === 0)
                        this.calls.delete(sessionId);
                    stopped.resolve();
                } };
            leases.add(lease);
            this.calls.set(sessionId, leases);
            lifetime.addEventListener('abort', lease.release, { once: true });
            try {
                yield { active: true };
                await stopped.promise;
            }
            finally {
                lifetime.removeEventListener('abort', lease.release);
                lease.release();
            }
        }
    };
})();
/** No state transition starts a model turn; the next ordinary request records the current channel. */
export default PersonalAgent;
