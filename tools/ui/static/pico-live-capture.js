// Browsers resample the microphone to the context rate. Send 20 ms mono packets.
class PicoLiveCapture extends AudioWorkletProcessor {
	constructor() {
		super();
		this.samples = new Int16Array(480);
		this.offset = 0;
	}
	process(inputs, outputs) {
		// A disabled microphone can yield no input channels. The silent output keeps time.
		const channel = inputs[0]?.[0] ?? outputs[0]?.[0];

		if (!channel) return true;

		for (const value of channel) {
			this.samples[this.offset++] = Math.max(-32768, Math.min(32767, Math.round(value * 32768)));

			if (this.offset === this.samples.length) {
				this.port.postMessage(this.samples, [this.samples.buffer]);
				this.samples = new Int16Array(480);
				this.offset = 0;
			}
		}

		return true;
	}
}
registerProcessor('pico-live-capture', PicoLiveCapture);
