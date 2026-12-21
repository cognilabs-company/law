class THMicrophone extends AudioWorkletProcessor {
  constructor() {
    super();
    this.batch = new Int16Array(1024);
    this.position = 0;
  }
  process(inputs) {
    for (const sample of inputs[0]?.[0] || []) {
      this.batch[this.position++] = Math.round(
        Math.max(-1, Math.min(1, sample)) * 32767,
      );
      if (this.position === this.batch.length) {
        this.port.postMessage(this.batch.buffer);
        this.position = 0;
      }
    }
    return true;
  }
}
registerProcessor("th-microphone", THMicrophone);
