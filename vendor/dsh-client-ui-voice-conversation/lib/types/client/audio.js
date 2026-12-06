/** AudioWorklet microphone ownership and ordered PCM playback for one call. */
import { CAPTURE_RATE } from "./utterance.js";
/** Localized failure identity; provider details never enter this browser error. */
export class VoiceAudioError extends Error {
    kind;
    constructor(kind) {
        super(kind);
        this.kind = kind;
    }
}
// The worklet's protocol is one transferable Float32Array per render quantum.
const WORKLET = `class VoiceCapture extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) { const frame = channel.slice(); this.port.postMessage(frame, [frame.buffer]); }
    return true;
  }
}
registerProcessor('dsh-voice-capture', VoiceCapture);`;
/** Browser resources for one call; late microphone grants release their tracks. */
export class BrowserCallAudio {
    volume;
    meter;
    context;
    stream;
    source;
    worklet;
    nodes = new Map();
    nextTime = 0;
    closed = false;
    disposal;
    constructor(volume = () => 1, meter = () => { }) {
        this.volume = volume;
        this.meter = meter;
    }
    async activate() {
        if (typeof AudioContext === 'undefined' || typeof AudioWorkletNode === 'undefined' || !navigator.mediaDevices) {
            throw new VoiceAudioError('unavailable');
        }
        this.context = new AudioContext({ sampleRate: CAPTURE_RATE });
        try {
            await this.context.resume();
        }
        catch (_error) {
            throw new VoiceAudioError('playback');
        }
        if (this.closed)
            return;
        if (this.context.sampleRate !== CAPTURE_RATE)
            throw new VoiceAudioError('unavailable');
    }
    async capture(frame, failure, signal) {
        const context = this.context;
        if (!context || !context.audioWorklet)
            throw new VoiceAudioError('unavailable');
        const acquisition = navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true,
                noiseSuppression: true, autoGainControl: true }, video: false });
        const cancelled = Promise.withResolvers();
        const abort = () => { cancelled.reject(signal.reason); };
        let released = false;
        const release = (stream) => {
            if (released)
                return;
            released = true;
            for (const track of stream.getTracks())
                track.stop();
        };
        signal.addEventListener('abort', abort, { once: true });
        void acquisition.then((stream) => { if (signal.aborted || this.closed)
            release(stream); }, () => { });
        try {
            signal.throwIfAborted();
            const stream = await Promise.race([acquisition, cancelled.promise]);
            if (signal.aborted || this.closed) {
                release(stream);
                throw signal.reason ?? new DOMException('Voice call ended', 'AbortError');
            }
            this.stream = stream;
        }
        catch (error) {
            if (signal.aborted)
                throw signal.reason;
            throw new VoiceAudioError(error instanceof DOMException && error.name === 'NotAllowedError' ? 'permission' : 'microphone');
        }
        finally {
            signal.removeEventListener('abort', abort);
        }
        signal.throwIfAborted();
        const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
        try {
            await context.audioWorklet.addModule(url);
        }
        finally {
            URL.revokeObjectURL(url);
        }
        signal.throwIfAborted();
        this.source = context.createMediaStreamSource(this.stream);
        this.worklet = new AudioWorkletNode(context, 'dsh-voice-capture', { numberOfInputs: 1, numberOfOutputs: 0 });
        this.worklet.port.onmessage = (event) => {
            if (this.closed || signal.aborted)
                return;
            if (!(event.data instanceof Float32Array)) {
                failure();
                return;
            }
            let energy = 0;
            for (const sample of event.data)
                energy += sample * sample;
            this.meter(Math.min(1, Math.sqrt(energy / event.data.length) * 8));
            frame(event.data);
        };
        this.worklet.onprocessorerror = failure;
        for (const track of this.stream.getTracks())
            track.addEventListener('ended', failure, { signal });
        this.source.connect(this.worklet);
    }
    append(encoded, sampleRate) {
        const context = this.context;
        if (!context || this.closed)
            return;
        const binary = atob(encoded);
        if (binary.length % 2 !== 0)
            throw new VoiceAudioError('playback');
        if (binary.length === 0)
            return;
        const buffer = context.createBuffer(1, binary.length / 2, sampleRate), samples = buffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) {
            const value = binary.charCodeAt(i * 2) | binary.charCodeAt(i * 2 + 1) << 8;
            samples[i] = (value >= 32768 ? value - 65536 : value) / 32768;
        }
        const source = context.createBufferSource(), gain = context.createGain(), done = Promise.withResolvers();
        const finish = () => { source.disconnect(); gain.disconnect(); this.nodes.delete(source); done.resolve(); };
        this.nodes.set(source, { done: done.promise, finish });
        gain.gain.value = this.volume();
        gain.connect(context.destination);
        source.buffer = buffer;
        source.connect(gain);
        source.onended = finish;
        const at = Math.max(context.currentTime, this.nextTime);
        this.nextTime = at + buffer.duration;
        source.start(at);
    }
    async drain() { await Promise.all([...this.nodes.values()].map(node => node.done)); }
    stopPlayback() {
        for (const [source, node] of [...this.nodes]) {
            source.stop();
            node.finish();
        }
        this.nextTime = 0;
    }
    async pause() { this.meter(0); if (!this.closed && this.context)
        await this.context.suspend(); }
    async resume() { if (!this.closed && this.context)
        await this.context.resume(); }
    dispose() {
        if (this.disposal)
            return this.disposal;
        this.closed = true;
        this.meter(0);
        this.stopPlayback();
        this.source?.disconnect();
        if (this.worklet) {
            this.worklet.port.onmessage = null;
            this.worklet.onprocessorerror = null;
            this.worklet.port.close();
            this.worklet.disconnect();
        }
        this.stream?.getTracks().forEach((track) => { track.stop(); });
        const context = this.context;
        this.disposal = context && context.state !== 'closed' ? context.close() : Promise.resolve();
        return this.disposal;
    }
}
