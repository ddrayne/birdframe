// Local clips are decoded by the player at 16 kHz. Keep that PCM unchanged.
// Hann-windowed 32 ms Fourier transforms, 50% overlap, DC through Nyquist.
export function analyse(buffer) {
  const size = 512, hop = size / 2, bins = hop + 1;
  const frames = Math.max(1, Math.ceil(buffer.length / hop));
  const power = new Float32Array(frames * bins);
  const real = new Float64Array(size), imag = new Float64Array(size);
  const taper = new Float64Array(size), reverse = new Uint16Array(size);
  const cosine = new Float64Array(hop), sine = new Float64Array(hop);
  for (let i = 0; i < size; i++) {
    taper[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size);
    reverse[i] = (reverse[i >> 1] >> 1) | ((i & 1) * hop);
    if (i < hop) {
      cosine[i] = Math.cos(-2 * Math.PI * i / size);
      sine[i] = Math.sin(-2 * Math.PI * i / size);
    }
  }
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let t = 0; t < frames; t++) {
      // Centre each transform in its time bin. Zero-pad only past the ends.
      const start = t * hop - hop / 2;
      for (let i = 0; i < size; i++) real[reverse[i]] = (samples[start+i] || 0) * taper[i];
      imag.fill(0);
      for (let span = 2; span <= size; span *= 2) {
        const half = span / 2;
        for (let block = 0; block < size; block += span) {
          for (let j = 0; j < half; j++) {
            const a = block + j, b = a + half, k = j * size / span;
            const re = real[b] * cosine[k] - imag[b] * sine[k];
            const im = real[b] * sine[k] + imag[b] * cosine[k];
            real[b] = real[a] - re;
            imag[b] = imag[a] - im;
            real[a] += re;
            imag[a] += im;
          }
        }
      }
      for (let f = 0; f < bins; f++) {
        // Single-sided power, summed across channels to avoid phase cancellation.
        const scale = f === 0 || f === hop ? 1 : 4;
        power[t * bins + f] += scale * (real[f] ** 2 + imag[f] ** 2);
      }
    }
  }
  return {
    power, frames, bins, seconds: buffer.duration,
    hz: buffer.sampleRate / size, dt: hop / buffer.sampleRate,
  };
}

// Max-pool nearby frames and bins for a bounded mesh. Keep the exact winning
// FFT index in each cell so a picked ridge can seek to the original sound.
export function surface(data, lowHz, maxColumns = 360, maxRows = 130) {
  const {bins, frames, power, dt, hz, seconds} = data;
  const first = Math.max(0, Math.min(bins - 1, Math.ceil(lowHz / hz)));
  const xt = Math.ceil(frames / maxColumns), yf = Math.ceil((bins - first) / maxRows);
  const width = Math.ceil(frames / xt), height = Math.ceil((bins - first) / yf);
  const strongest = new Uint32Array(width * height);
  const crest = new Uint32Array(width);
  const db = new Float32Array(width * height);
  let peak = 0;
  for (let col = 0; col < width; col++) {
    let loudest = 0;
    for (let row = 0; row < height; row++) {
      const index = col + width * row;
      const low = first + row * yf;
      let winner = col * xt * bins + low;
      for (let t = col * xt; t < Math.min(frames, (col + 1) * xt); t++) {
        for (let f = low; f < Math.min(bins, low + yf); f++) {
          const sample = t * bins + f;
          if (power[sample] > power[winner]) winner = sample;
        }
      }
      strongest[index] = winner;
      peak = Math.max(peak, power[winner]);
      if (power[winner] > loudest) {
        loudest = power[winner];
        crest[col] = row;
      }
    }
  }
  for (let i = 0; i < db.length; i++) {
    db[i] = peak ? 10 * Math.log10(power[strongest[i]] / peak) : -Infinity;
  }
  function read(col, row = crest[col]) {
    const index = col + width * row, sample = strongest[index];
    return {col, row, time: Math.min(seconds, (Math.floor(sample / bins) + 0.5) * dt),
      hz: (sample % bins) * hz, db: db[index]};
  }
  return {width, height, db, seconds, low: first * hz, high: hz * (bins - 1), read, peak};
}
