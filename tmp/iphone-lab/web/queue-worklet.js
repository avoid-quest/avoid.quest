// Plays blocks given over its port, and counts every frame it had nothing for.
class Queue extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.startAt = options.processorOptions.startAt;
    this.blocks = []; this.at = 0; this.queued = 0; this.started = false;
    this.missing = 0; this.gaps = 0; this.inGap = false; this.played = 0; this.calls = 0; this.firstSound = null;
    this.sum = 0; this.count = 0; this.quietest = Infinity; this.lastTime = null; this.skipped = 0;
    this.port.onmessage = ({ data }) => { this.blocks.push(data); this.queued += data[0].length; };
  }
  process(_, [output]) {
    // A jump of the context's own clock between two calls is a gap too.
    if (this.lastTime !== null && currentFrame - this.lastTime !== 128) this.skipped += currentFrame - this.lastTime - 128;
    this.lastTime = currentFrame;
    const size = output[0].length;
    if (!this.started && this.queued >= this.startAt) this.started = true;
    if (this.started) {
      let done = 0;
      while (done < size && this.blocks.length) {
        const [left, right] = this.blocks[0];
        const some = Math.min(size - done, left.length - this.at);
        output[0].set(left.subarray(this.at, this.at + some), done);
        output[1]?.set((right ?? left).subarray(this.at, this.at + some), done);
        this.at += some; done += some; this.queued -= some;
        if (this.at === left.length) { this.blocks.shift(); this.at = 0; }
      }
      this.played += done;
      if (done < size) { this.missing += size - done; if (!this.inGap) this.gaps++; this.inGap = true; } else this.inGap = false;
      for (const sample of output[0]) this.sum += sample * sample;
      this.count += size;
      if (this.firstSound === null && this.sum > 1e-6) this.firstSound = currentTime;
    }
    if (++this.calls % 375 === 0) {
      const rms = this.count ? Math.sqrt(this.sum / this.count) : 0;
      if (this.started) this.quietest = Math.min(this.quietest, rms);
      this.sum = 0; this.count = 0;
      this.port.postMessage({ queued: this.queued / sampleRate, missing: this.missing, gaps: this.gaps, played: this.played / sampleRate, quietest: this.quietest, rms, firstSound: this.firstSound, skipped: this.skipped });
    }
    return true;
  }
}
registerProcessor("queue", Queue);
