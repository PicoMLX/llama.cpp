// Pico One VoiceInput uses eight 20 ms frames and a lower release threshold.
export class SpeechOnset {
	private loud = 0;
	private talking = false;
	append(frame: Int16Array, playing = true) {
		let energy = 0;

		for (const s of frame) energy += (s / 32768) ** 2;
		energy /= frame.length;

		if (energy > 0.015 ** 2) {
			this.loud = Math.min(8, this.loud + 1);

			// Keep measuring speech during playback gaps. Only consume the onset
			// when there is actually a reply to stop.
			if (playing && this.loud === 8 && !this.talking) {
				this.talking = true;

				return true;
			}
		} else if (energy < 0.008 ** 2) {
			this.loud = Math.max(0, this.loud - 2);

			if (!this.loud) this.talking = false;
		}

		return false;
	}
}

export type CallState = 'Connecting' | 'Loading voice' | 'Listening' | 'Speaking';

export class LiveCall {
	private abort = new AbortController();
	private audio?: AudioContext;
	private readonly caption: (delta: string, reset: boolean) => void;
	private capture?: AudioWorkletNode;
	private epoch = 0;
	private readonly error: (message: string) => void;
	private mic?: MediaStream;
	private muted = false;
	private next = 0;
	private onset = new SpeechOnset();
	private queue = new Set<AudioBufferSourceNode>();
	private ready = false;

	private socket?: WebSocket;
	private readonly status: (state: CallState) => void;
	private timeout?: number;

	constructor(
		status: (state: CallState) => void,
		caption: (delta: string, reset: boolean) => void,
		error: (message: string) => void
	) {
		this.status = status;
		this.caption = caption;
		this.error = error;
	}

	interrupt() {
		this.flush();
		this.epoch++;
		this.status('Listening');

		if (this.socket?.readyState === WebSocket.OPEN)
			this.socket.send(JSON.stringify({ type: 'pico.interrupt' }));
	}

	mute(muted: boolean) {
		this.muted = muted;
		this.mic?.getAudioTracks().forEach((t) => (t.enabled = !muted));

		if (this.socket?.readyState === WebSocket.OPEN)
			this.socket.send(
				JSON.stringify({ type: muted ? 'session.input_audio.mute' : 'session.input_audio.unmute' })
			);
	}

	async start(model: string, key: string) {
		try {
			if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
				throw new Error('Open Web Chat over trusted HTTPS or localhost to use the microphone.');

			const audio = (this.audio = new AudioContext({ sampleRate: 24000 }));

			await audio.resume();

			if (this.abort.signal.aborted) return;

			if (audio.sampleRate !== 24000 || !audio.audioWorklet)
				throw new Error('This browser cannot stream 24 kHz audio.');

			await audio.audioWorklet.addModule('/pico-live-capture.js');

			if (this.abort.signal.aborted) return;

			const mic = await navigator.mediaDevices.getUserMedia({
				audio: {
					autoGainControl: true,
					channelCount: 1,
					echoCancellation: true,
					noiseSuppression: true
				}
			});

			if (this.abort.signal.aborted) {
				mic.getTracks().forEach((t) => t.stop());

				return;
			}

			this.mic = mic;
			for (const track of mic.getAudioTracks()) {
				track.onended = () => this.fail('Microphone disconnected.');
			}
			this.timeout = window.setTimeout(() => this.fail('Voice connection timed out.'), 120000);
			const response = await fetch('/v1/live/tickets', {
				cache: 'no-store',
				headers: key ? { Authorization: 'Bearer ' + key } : {},
				method: 'POST',
				redirect: 'error',
				signal: this.abort.signal
			});

			if (!response.ok)
				throw new Error('Could not start voice. Check your sign-in and server address.');

			const token = await response.text();

			if (this.abort.signal.aborted) return;

			const url = new URL('/v1/live/sessions', location.href);

			url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
			const socket = (this.socket = new WebSocket(url, ['pico-live', 'ticket.' + token]));

			socket.onopen = () => {
				if (this.abort.signal.aborted) return;

				this.status('Loading voice');
				socket.send(
					JSON.stringify({
						session: {
							audio: { format: { rate: 24000, type: 'audio/pcm' } },
							model
						},
						type: 'session.start'
					})
				);
			};
			socket.onmessage = (event) => {
				if (this.abort.signal.aborted) return;

				try {
					const msg = JSON.parse(event.data);

					switch (msg.type) {
						case 'session.started': {
							clearTimeout(this.timeout);
							const capture = (this.capture = new AudioWorkletNode(audio, 'pico-live-capture', {
								channelCount: 1,
								channelCountMode: 'explicit'
							}));

							capture.onprocessorerror = () => this.fail('Microphone processing stopped.');
							capture.port.onmessage = (event) => this.sendFrame(event.data);
							audio.createMediaStreamSource(mic).connect(capture);
							capture.connect(audio.destination); // Worklet output stays silent.
							this.ready = true;
							this.status('Listening');

							break;
						}
						case 'session.output_audio.delta':
							if (msg.pico_epoch === this.epoch) this.play(msg.delta);

							break;
						case 'session.output_transcript.delta':
							if (msg.pico_epoch === this.epoch) this.caption(msg.delta, msg.pico_turn_started);

							break;
						case 'error':
							this.fail(msg.error.message);

							break;
						case 'session.closed':
							this.fail('The server ended the call.');

							break;
					}
				} catch {
					this.fail('Could not play the voice response.');
				}
			};
			socket.onerror = socket.onclose = () => this.fail('Voice connection lost.');
		} catch (error) {
			this.fail(error instanceof Error ? error.message : 'Could not start the microphone.');
		}
	}

	stop() {
		if (this.abort.signal.aborted) return;

		this.abort.abort();
		clearTimeout(this.timeout);
		this.ready = false;
		this.capture?.port.close();
		this.capture?.disconnect();
		this.mic?.getTracks().forEach((t) => t.stop());
		this.flush();
		void this.audio?.close();
		const ws = this.socket;

		if (ws?.readyState !== WebSocket.OPEN) {
			ws?.close();

			return;
		}

		// Release devices first, then allow the server to finalize the session.
		const timeout = window.setTimeout(() => ws.close(), 5000);

		ws.onclose = () => clearTimeout(timeout);
		ws.onmessage = (event) => {
			try {
				if (JSON.parse(event.data).type !== 'session.closed') return;
			} catch {
				/* Close on invalid data too. */
			}
			clearTimeout(timeout);
			ws.close();
		};
		ws.send(JSON.stringify({ type: 'session.close' }));
	}

	private fail(message: string) {
		if (this.abort.signal.aborted) return;

		this.stop();
		this.error(message);
	}

	private flush() {
		for (const source of this.queue) source.stop();
		this.queue.clear();
		this.next = 0;
	}

	private play(delta: string) {
		const audio = this.audio!;
		const pcm = new Int16Array(Uint8Array.from(atob(delta), (c) => c.charCodeAt(0)).buffer);

		if (!pcm.length) return;

		if (this.next - audio.currentTime > 3) return this.fail('Audio playback fell behind.');

		const source = audio.createBufferSource();

		source.buffer = audio.createBuffer(1, pcm.length, 24000);
		const samples = source.buffer.getChannelData(0);

		for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 32768;
		source.connect(audio.destination);
		source.onended = () => {
			if (this.queue.delete(source) && !this.queue.size && this.ready) this.status('Listening');
		};
		this.queue.add(source);
		this.next = Math.max(this.next, audio.currentTime + 0.02);
		source.start(this.next);
		this.next += source.buffer.duration;
		this.status('Speaking');
	}

	private sendFrame(frame: Int16Array) {
		const ws = this.socket;

		if (!this.ready || ws?.readyState !== WebSocket.OPEN) return;

		if (ws.bufferedAmount > 128000) return this.fail('Network too slow for live audio.');

		if (this.muted) frame.fill(0);

		if (this.onset.append(frame, this.queue.size > 0)) this.interrupt();

		ws.send(
			JSON.stringify({
				audio: btoa(String.fromCharCode(...new Uint8Array(frame.buffer))),
				type: 'session.input_audio.append'
			})
		);
	}
}
