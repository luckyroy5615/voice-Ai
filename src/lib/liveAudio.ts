import { SupportedLanguage } from '../types/voicecare';

const SPEECH_LOCALE_MAP: Record<SupportedLanguage, string> = {
  te: 'te-IN',
  hi: 'hi-IN',
  ta: 'ta-IN',
  kn: 'kn-IN',
  mr: 'mr-IN',
  bn: 'bn-IN',
  en: 'en-IN',
};

export function createOrResumePlaybackContext(
  ctxRef: { current: AudioContext | null }
): AudioContext {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  if (!ctxRef.current || ctxRef.current.state === 'closed') {
    ctxRef.current = new AudioCtx({ sampleRate: 24000 });
  }
  const ctx = ctxRef.current;
  if (ctx.state === 'suspended') {
    void ctx.resume();
  }
  // Play a 1-sample silent buffer inside the synchronous user gesture to unlock audio output
  try {
    const buffer = ctx.createBuffer(1, 1, 24000);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
  } catch {
    // ignore if already unlocked
  }
  return ctx;
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function floatTo16BitPcmBase64(float32Array: Float32Array): string {
  const buffer = new ArrayBuffer(float32Array.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32Array.length; i++) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function decodePcm24kToFloat32(base64Pcm: string): Float32Array {
  const bytes = base64ToUint8Array(base64Pcm);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const floats = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    floats[i] = view.getInt16(i * 2, true) / 32768;
  }
  return floats;
}

export function schedulePcm24kChunk(
  ctx: AudioContext,
  base64Pcm: string,
  nextStartTimeRef: { current: number },
  activeSourcesRef: { current: Set<AudioBufferSourceNode> },
  onAllEnded?: () => void
): number {
  const floats = decodePcm24kToFloat32(base64Pcm);
  if (floats.length === 0) return 0;

  if (ctx.state === 'suspended') {
    void ctx.resume();
  }

  const audioBuffer = ctx.createBuffer(1, floats.length, 24000);
  audioBuffer.getChannelData(0).set(floats);

  const source = ctx.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(ctx.destination);

  const now = ctx.currentTime;
  const startAt = Math.max(now + 0.01, nextStartTimeRef.current);
  nextStartTimeRef.current = startAt + audioBuffer.duration;

  activeSourcesRef.current.add(source);
  source.onended = () => {
    activeSourcesRef.current.delete(source);
    if (activeSourcesRef.current.size === 0 && onAllEnded) {
      onAllEnded();
    }
  };
  source.start(startAt);
  return audioBuffer.duration;
}

export function stopScheduledSources(
  activeSourcesRef: { current: Set<AudioBufferSourceNode> },
  nextStartTimeRef: { current: number }
) {
  for (const src of activeSourcesRef.current) {
    try {
      src.stop();
    } catch {
      // already stopped
    }
  }
  activeSourcesRef.current.clear();
  nextStartTimeRef.current = 0;
}

export async function playWavBase64ViaContext(
  ctx: AudioContext,
  base64Wav: string,
  activeSourceRef: { current: AudioBufferSourceNode | null }
): Promise<void> {
  if (activeSourceRef.current) {
    try {
      activeSourceRef.current.stop();
    } catch {
      // ignore
    }
    activeSourceRef.current = null;
  }
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }
  const bytes = base64ToUint8Array(base64Wav);
  const arrayBuffer = new Uint8Array(bytes).buffer;
  const decoded = await ctx.decodeAudioData(arrayBuffer);

  await new Promise<void>((resolve) => {
    const source = ctx.createBufferSource();
    source.buffer = decoded;
    source.connect(ctx.destination);
    activeSourceRef.current = source;
    source.onended = () => {
      if (activeSourceRef.current === source) {
        activeSourceRef.current = null;
      }
      resolve();
    };
    source.start(0);
  });
}

export function speakBrowserFallback(
  text: string,
  lang: SupportedLanguage = 'te'
): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      resolve(false);
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      const targetLocale = SPEECH_LOCALE_MAP[lang] || 'te-IN';
      utterance.lang = targetLocale;
      utterance.rate = 0.95;

      const voices = window.speechSynthesis.getVoices();
      const exactVoice = voices.find((v) =>
        v.lang.toLowerCase().startsWith(targetLocale.slice(0, 2).toLowerCase())
      );
      if (exactVoice) {
        utterance.voice = exactVoice;
      }

      utterance.onend = () => resolve(true);
      utterance.onerror = () => resolve(false);
      window.speechSynthesis.speak(utterance);
    } catch {
      resolve(false);
    }
  });
}
