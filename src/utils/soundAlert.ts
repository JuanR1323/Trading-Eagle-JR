let audioCtx: AudioContext | null = null;

export function playQuantChime(type: 'signal' | 'warning' | 'price' = 'signal') {
  try {
    const AudioContextClass =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;

    if (!audioCtx) {
      audioCtx = new AudioContextClass();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }

    const now = audioCtx.currentTime;
    const playTone = (freq: number, startOffset: number, duration: number, vol = 0.08) => {
      if (!audioCtx) return;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type === 'warning' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(vol, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    if (type === 'signal') {
      playTone(587.33, 0, 0.16); // D5
      playTone(880.0, 0.11, 0.24); // A5
    } else if (type === 'price') {
      playTone(783.99, 0, 0.14); // G5
      playTone(1046.5, 0.12, 0.22); // C6
    } else {
      playTone(349.23, 0, 0.18); // F4
      playTone(293.66, 0.15, 0.24); // D4
    }
  } catch {
    // Ignore audio context restriction errors
  }
}
