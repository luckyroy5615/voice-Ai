import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  Square,
  Send,
  Volume2,
  VolumeX,
  Loader2,
  AlertCircle,
  Play,
  PhoneCall,
  PhoneOff,
  Users,
  RefreshCw,
} from 'lucide-react';
import {
  AppointmentBooking,
  ConversationMessage,
  DiscoveredClinic,
  FamilyMember,
  SupportedLanguage,
  UrgencyLevel,
} from '../types/voicecare';
import { LANGUAGE_OPTIONS, VOICE_SAMPLE_PROMPTS } from '../data/voicecareData';
import {
  floatTo16BitPcmBase64,
  schedulePcm24kChunk,
  stopScheduledSources,
} from '../lib/liveAudio';

interface VoiceCareHeroProps {
  preferredLanguage: SupportedLanguage;
  onLanguageChange: (lang: SupportedLanguage) => void;
  voiceReplyEnabled: boolean;
  onToggleVoiceReply: () => void;
  familyMembers: FamilyMember[];
  selectedMemberId: string;
  onSelectMember: (id: string) => void;
  onOpenAddMember: () => void;
  isProcessing: boolean;
  isPlayingTts: boolean;
  errorMessage: string | null;
  onClearError: () => void;
  conversation: ConversationMessage[];
  urgencyBanner: UrgencyLevel;
  locationName: string;
  userCoords: { lat: number; lng: number } | null;
  discoveredClinics: DiscoveredClinic[];
  activeAppointments: AppointmentBooking[];
  playbackCtxRef: React.MutableRefObject<AudioContext | null>;
  onUnlockAudio: () => AudioContext | null;
  onStopTts: () => void;
  onSubmitAudio: (audioBase64: string, mimeType: string) => Promise<boolean>;
  onSubmitText: (text: string, langOverride?: SupportedLanguage) => Promise<boolean>;
  onReplayAudio: (text: string, lang?: SupportedLanguage) => Promise<boolean>;
  onLiveTranscript: (role: 'user' | 'assistant', text: string) => void;
  onLiveClinicsUpdated: (clinics: DiscoveredClinic[]) => void;
  onLiveAppointmentBooked: (booking: {
    tokenNumber: string;
    clinicPlaceId?: string;
    clinicName: string;
    appointmentDate: string;
    appointmentTime: string;
    patientName?: string;
    symptomSummaryEnglish?: string;
  }) => void;
  onLiveEmergencyAlert: () => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const SPEECH_LOCALE_MAP: Record<SupportedLanguage, string> = {
  te: 'te-IN',
  hi: 'hi-IN',
  ta: 'ta-IN',
  kn: 'kn-IN',
  mr: 'mr-IN',
  bn: 'bn-IN',
  en: 'en-IN',
};

export const VoiceCareHero: React.FC<VoiceCareHeroProps> = ({
  preferredLanguage,
  onLanguageChange,
  voiceReplyEnabled,
  onToggleVoiceReply,
  familyMembers,
  selectedMemberId,
  onSelectMember,
  onOpenAddMember,
  isProcessing,
  isPlayingTts,
  errorMessage,
  onClearError,
  conversation,
  urgencyBanner,
  locationName,
  userCoords,
  discoveredClinics,
  activeAppointments,
  playbackCtxRef,
  onUnlockAudio,
  onStopTts,
  onSubmitAudio,
  onSubmitText,
  onReplayAudio,
  onLiveTranscript,
  onLiveClinicsUpdated,
  onLiveAppointmentBooked,
  onLiveEmergencyAlert,
}) => {
  const [isRecording, setIsRecording] = useState(false);
  const [handsFreeLoop, setHandsFreeLoop] = useState(true);
  const [liveCallState, setLiveCallState] = useState<'idle' | 'connecting' | 'active'>('idle');
  const liveCallStateRef = useRef(liveCallState);
  liveCallStateRef.current = liveCallState;
  const [liveAiSpeaking, setLiveAiSpeaking] = useState(false);
  const [livePreview, setLivePreview] = useState('');
  const [typedInput, setTypedInput] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [micNotice, setMicNotice] = useState<string | null>(null);
  const [bars, setBars] = useState<number[]>(Array(18).fill(14));

  // Refs for standard Tap-to-Speak recorder + auto-silence detection
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const handsFreeRef = useRef(handsFreeLoop);
  handsFreeRef.current = handsFreeLoop;

  // Refs for Two-Way Live Voice Call WebSocket session
  const liveWsRef = useRef<WebSocket | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveInputCtxRef = useRef<AudioContext | null>(null);
  const liveProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const liveActiveSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const liveNextStartTimeRef = useRef<number>(0);
  const liveReadyRef = useRef<boolean>(false);

  const cleanupTapRecorder = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (timerRef.current) window.clearInterval(timerRef.current);
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setBars(Array(18).fill(14));
  }, []);

  const stopLiveCall = useCallback(() => {
    liveReadyRef.current = false;
    stopScheduledSources(liveActiveSourcesRef, liveNextStartTimeRef);
    setLiveAiSpeaking(false);

    if (liveProcessorRef.current) {
      try {
        liveProcessorRef.current.disconnect();
      } catch {
        // ignore
      }
      liveProcessorRef.current = null;
    }
    if (liveInputCtxRef.current) {
      liveInputCtxRef.current.close().catch(() => {});
      liveInputCtxRef.current = null;
    }
    if (liveStreamRef.current) {
      liveStreamRef.current.getTracks().forEach((t) => t.stop());
      liveStreamRef.current = null;
    }
    if (liveWsRef.current) {
      try {
        liveWsRef.current.close();
      } catch {
        // ignore
      }
      liveWsRef.current = null;
    }
    setLiveCallState('idle');
    setBars(Array(18).fill(14));
  }, []);

  useEffect(() => {
    return () => {
      cleanupTapRecorder();
      stopLiveCall();
    };
  }, [cleanupTapRecorder, stopLiveCall]);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupTapRecorder();
      setIsRecording(false);
    }
  }, [cleanupTapRecorder]);

  const startRecording = useCallback(async () => {
    if (liveCallState !== 'idle') {
      stopLiveCall();
    }
    onUnlockAudio();
    onStopTts();
    onClearError();
    setMicNotice(null);
    setLivePreview('');
    setSeconds(0);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicNotice(
        'Microphone is unavailable in this browser. Tap a sample phrase or type your request below.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);

      const freqBuf = new Uint8Array(analyser.frequencyBinCount);
      const timeBuf = new Float32Array(analyser.fftSize);
      const startedAt = Date.now();
      let hasSpoken = false;
      let lastLoudAt = Date.now();
      let autoStopTriggered = false;

      const tick = () => {
        analyser.getByteFrequencyData(freqBuf);
        analyser.getFloatTimeDomainData(timeBuf);

        let sumSq = 0;
        for (let i = 0; i < timeBuf.length; i++) {
          sumSq += timeBuf[i] * timeBuf[i];
        }
        const rms = Math.sqrt(sumSq / timeBuf.length);

        const nextBars: number[] = [];
        for (let i = 0; i < 18; i++) {
          const v = freqBuf[i % freqBuf.length] ?? 0;
          nextBars.push(Math.max(12, Math.min(100, Math.round((v / 255) * 100))));
        }
        setBars(nextBars);

        const now = Date.now();
        if (rms > 0.025) {
          hasSpoken = true;
          lastLoudAt = now;
        } else if (
          handsFreeRef.current &&
          hasSpoken &&
          !autoStopTriggered &&
          now - startedAt > 1200 &&
          now - lastLoudAt > 1500
        ) {
          autoStopTriggered = true;
          stopRecording();
          return;
        }

        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);

      const win = window as unknown as {
        SpeechRecognition?: new () => SpeechRecognitionLike;
        webkitSpeechRecognition?: new () => SpeechRecognitionLike;
      };
      const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
      if (SpeechRec) {
        try {
          const rec = new SpeechRec();
          rec.continuous = true;
          rec.interimResults = true;
          rec.lang = SPEECH_LOCALE_MAP[preferredLanguage] || 'te-IN';
          rec.onresult = (ev) => {
            let text = '';
            for (let i = 0; i < ev.results.length; i++) {
              text += ev.results[i][0].transcript + ' ';
            }
            setLivePreview(text.trim());
          };
          rec.onerror = () => {};
          rec.start();
          recognitionRef.current = rec;
        } catch {
          // optional live preview only
        }
      }

      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType: mime });
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const cleanMime = mime.split(';')[0] || 'audio/webm';
        const chunks = chunksRef.current;
        cleanupTapRecorder();
        setIsRecording(false);
        if (chunks.length === 0) return;
        const blob = new Blob(chunks, { type: cleanMime });
        if (blob.size < 400) return;
        const reader = new FileReader();
        reader.onloadend = async () => {
          const dataUrl = reader.result as string;
          const base64 = dataUrl.split(',')[1] || '';
          if (base64) {
            const ok = await onSubmitAudio(base64, cleanMime);
            // In hands-free back-and-forth mode, wait briefly after AI finishes speaking and listen for the patient's next turn
            if (ok && handsFreeRef.current) {
              window.setTimeout(() => {
                if (handsFreeRef.current && liveCallStateRef.current === 'idle') {
                  void startRecording();
                }
              }, 350);
            }
          }
        };
        reader.readAsDataURL(blob);
      };

      recorder.start(250);
      setIsRecording(true);
      timerRef.current = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    } catch (err) {
      cleanupTapRecorder();
      const msg = err instanceof Error ? err.message : 'Permission denied';
      setMicNotice(
        `Microphone unavailable (${msg}). You can test every language with the sample voice phrases or input box below.`
      );
    }
  }, [
    cleanupTapRecorder,
    liveCallState,
    onClearError,
    onStopTts,
    onSubmitAudio,
    onUnlockAudio,
    preferredLanguage,
    stopLiveCall,
    stopRecording,
  ]);

  const startLiveCall = useCallback(async () => {
    if (isRecording) {
      stopRecording();
    }
    const outputCtx = onUnlockAudio();
    onStopTts();
    onClearError();
    setMicNotice(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicNotice(
        'Live voice call needs microphone access. Try typing or using the sample voice phrases below.'
      );
      return;
    }

    setLiveCallState('connecting');
    liveReadyRef.current = false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          sampleRate: 16000,
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      liveStreamRef.current = stream;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live`);
      liveWsRef.current = ws;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const inputCtx = new AudioCtx({ sampleRate: 16000 });
      liveInputCtxRef.current = inputCtx;
      if (inputCtx.state === 'suspended') {
        await inputCtx.resume();
      }

      const source = inputCtx.createMediaStreamSource(stream);
      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      liveProcessorRef.current = processor;

      // Silent gain node avoids mic echo while keeping ScriptProcessor active
      const silentGain = inputCtx.createGain();
      silentGain.gain.value = 0;
      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(inputCtx.destination);

      processor.onaudioprocess = (ev) => {
        const samples = ev.inputBuffer.getChannelData(0);
        // Drive live waveform bars from mic amplitude
        let sumSq = 0;
        for (let i = 0; i < samples.length; i += 8) {
          sumSq += samples[i] * samples[i];
        }
        const rms = Math.sqrt(sumSq / Math.max(1, samples.length / 8));
        const level = Math.min(100, Math.max(12, Math.round(rms * 520)));
        setBars((prev) => [...prev.slice(1), level]);

        const currentWs = liveWsRef.current;
        if (liveReadyRef.current && currentWs && currentWs.readyState === WebSocket.OPEN) {
          const base64Pcm = floatTo16BitPcmBase64(samples);
          currentWs.send(JSON.stringify({ type: 'audio', audio: base64Pcm }));
        }
      };

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'init',
            preferredLanguage,
            locationName,
            lat: userCoords?.lat,
            lng: userCoords?.lng,
            discoveredClinics: discoveredClinics.slice(0, 6).map((c) => ({
              placeId: c.placeId,
              name: c.name,
              address: c.address,
              phone: c.phone,
              directionsUri: c.directionsUri,
              distanceKm: c.distanceKm,
              doctorName: c.doctorName,
              specialty: c.specialty,
              estimatedWaitMins: c.estimatedWaitMins,
              slots: c.slots.map((s) => ({ dateLabel: s.dateLabel, time: s.time })),
            })),
            familyMembers,
            activeAppointments,
          })
        );
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as {
            type?: string;
            data?: string;
            text?: string;
            message?: string;
            clinics?: DiscoveredClinic[];
            booking?: {
              tokenNumber: string;
              clinicPlaceId?: string;
              clinicName: string;
              appointmentDate: string;
              appointmentTime: string;
              patientName?: string;
              symptomSummaryEnglish?: string;
            };
          };

          if (msg.type === 'ready') {
            liveReadyRef.current = true;
            setLiveCallState('active');
          } else if (msg.type === 'audio' && msg.data) {
            const ctx = playbackCtxRef.current || outputCtx || onUnlockAudio();
            if (ctx) {
              setLiveAiSpeaking(true);
              schedulePcm24kChunk(
                ctx,
                msg.data,
                liveNextStartTimeRef,
                liveActiveSourcesRef,
                () => setLiveAiSpeaking(false)
              );
            }
          } else if (msg.type === 'interrupted') {
            stopScheduledSources(liveActiveSourcesRef, liveNextStartTimeRef);
            setLiveAiSpeaking(false);
          } else if (msg.type === 'input_transcript' && msg.text) {
            setLivePreview(msg.text);
            onLiveTranscript('user', msg.text);
          } else if (msg.type === 'output_transcript' && msg.text) {
            onLiveTranscript('assistant', msg.text);
          } else if (msg.type === 'clinics_updated' && msg.clinics) {
            onLiveClinicsUpdated(msg.clinics);
          } else if (msg.type === 'appointment_booked' && msg.booking) {
            onLiveAppointmentBooked(msg.booking);
          } else if (msg.type === 'emergency_alert') {
            onLiveEmergencyAlert();
          } else if (msg.type === 'error') {
            setMicNotice(msg.message || 'Live voice session encountered an error.');
            stopLiveCall();
          } else if (msg.type === 'closed') {
            stopLiveCall();
          }
        } catch {
          // ignore malformed packet
        }
      };

      ws.onerror = () => {
        setMicNotice('Live voice call connection lost. Please try starting the call again.');
        stopLiveCall();
      };

      ws.onclose = () => {
        if (liveReadyRef.current) {
          stopLiveCall();
        }
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Microphone permission denied';
      setMicNotice(`Could not start live voice call (${msg}).`);
      stopLiveCall();
    }
  }, [
    activeAppointments,
    discoveredClinics,
    familyMembers,
    isRecording,
    locationName,
    onClearError,
    onLiveAppointmentBooked,
    onLiveClinicsUpdated,
    onLiveEmergencyAlert,
    onLiveTranscript,
    onStopTts,
    onUnlockAudio,
    playbackCtxRef,
    preferredLanguage,
    stopLiveCall,
    stopRecording,
    userCoords?.lat,
    userCoords?.lng,
  ]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      e.preventDefault();
      if (liveCallState !== 'idle') {
        stopLiveCall();
      } else if (!isRecording && !isProcessing) {
        void startRecording();
      } else if (isRecording) {
        stopRecording();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isProcessing, isRecording, liveCallState, startRecording, stopLiveCall, stopRecording]);

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = typedInput.trim();
    if (!val || isProcessing) return;
    onUnlockAudio();
    setTypedInput('');
    if (liveCallState === 'active' && liveWsRef.current?.readyState === WebSocket.OPEN) {
      liveWsRef.current.send(JSON.stringify({ type: 'text', text: val }));
      onLiveTranscript('user', val);
      return;
    }
    await onSubmitText(val);
  };

  const formatSec = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  return (
    <section
      aria-label="VoiceCare Conversational Assistant"
      className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5"
    >
      {/* Emergency Red-Flag Notice (Informational 108 Helpline) */}
      {urgencyBanner === 'emergency_red_flag' && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-red-50 border border-red-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <PhoneCall className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-red-900">
                Urgent Symptom Warning — Call 108 / 112 Immediately
              </h2>
              <p className="text-xs text-red-800 mt-0.5">
                Your symptoms may need immediate hospital care. Please call the free 108 Ambulance helpline or visit the nearest emergency hospital right away.
              </p>
            </div>
          </div>
          <a
            href="tel:108"
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            <PhoneCall className="w-4 h-4" />
            <span>Call 108 Ambulance</span>
          </a>
        </div>
      )}

      {/* Top Controls: Title + Family Selector + Audio Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 text-balance">
            Healthcare access starts with a conversation
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Start a two-way live voice call or tap to speak in Telugu, Hindi, Tamil, Kannada, Marathi, or English.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {/* Family Profile Switcher */}
          <div className="inline-flex items-center gap-1.5 bg-slate-100 px-2.5 py-1.5 rounded-xl min-h-[40px]">
            <Users className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            <select
              aria-label="Select patient profile"
              value={selectedMemberId}
              onChange={(e) => onSelectMember(e.target.value)}
              className="text-xs font-medium text-slate-800 bg-transparent focus:outline-none cursor-pointer"
            >
              {familyMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.relation})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onOpenAddMember}
              className="text-xs font-semibold text-teal-800 hover:underline pl-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              + Add
            </button>
          </div>

          <button
            type="button"
            onClick={() => setHandsFreeLoop((v) => !v)}
            className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 text-xs font-medium rounded-xl border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              handsFreeLoop
                ? 'bg-teal-50 border-teal-200 text-teal-900'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
            title="Automatically stop on pause and keep listening after VoiceCare replies"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{handsFreeLoop ? 'Auto Back & Forth On' : 'Single Turn Mode'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleVoiceReply}
            className={`inline-flex items-center gap-2 min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-xl border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              voiceReplyEnabled
                ? 'bg-teal-50 border-teal-200 text-teal-900'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {voiceReplyEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            <span>{voiceReplyEnabled ? 'Spoken Reply On' : 'Spoken Reply Off'}</span>
          </button>
        </div>
      </div>

      {/* Language Selection Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl"
          role="group"
          aria-label="Preferred spoken language"
        >
          {LANGUAGE_OPTIONS.map((lang) => (
            <button
              key={lang.code}
              type="button"
              onClick={() => {
                onUnlockAudio();
                onLanguageChange(lang.code);
              }}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                preferredLanguage === lang.code
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {lang.nativeLabel}
            </button>
          ))}
        </div>
        <span className="text-xs text-slate-500 hidden sm:inline">
          {liveCallState === 'active'
            ? liveAiSpeaking
              ? 'VoiceCare is speaking — talk anytime to interrupt'
              : 'Live call open — speak naturally, VoiceCare replies automatically'
            : 'Use Live Voice Call for real-time back-and-forth, or Tap to Speak'}
        </span>
      </div>

      {/* Primary Voice Capture Bar */}
      <div className="flex flex-col xl:flex-row items-stretch xl:items-center gap-3">
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {/* Two-Way Live Voice Call Button */}
          <button
            type="button"
            disabled={isProcessing || liveCallState === 'connecting'}
            onClick={() => (liveCallState === 'idle' ? void startLiveCall() : stopLiveCall())}
            className={`min-h-[56px] px-5 rounded-2xl font-semibold text-sm inline-flex items-center justify-center gap-2.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
              liveCallState === 'active'
                ? 'bg-red-600 hover:bg-red-700 text-white'
                : liveCallState === 'connecting'
                  ? 'bg-teal-600 text-white cursor-wait'
                  : 'bg-teal-700 hover:bg-teal-800 text-white'
            }`}
          >
            {liveCallState === 'connecting' ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>Connecting Call...</span>
              </>
            ) : liveCallState === 'active' ? (
              <>
                <PhoneOff className="w-5 h-5" />
                <span>{liveAiSpeaking ? 'End Call (AI Talking)' : 'End Voice Call'}</span>
              </>
            ) : (
              <>
                <PhoneCall className="w-5 h-5" />
                <span>Start Live Voice Call</span>
              </>
            )}
          </button>

          {/* Standard Tap to Speak (with auto-silence & auto-turn option) */}
          {liveCallState === 'idle' && (
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => (isRecording ? stopRecording() : void startRecording())}
              className={`min-h-[56px] px-5 rounded-2xl font-semibold text-sm inline-flex items-center justify-center gap-2.5 border transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                isRecording
                  ? 'bg-red-600 border-red-600 hover:bg-red-700 text-white'
                  : isProcessing
                    ? 'bg-slate-200 border-slate-200 text-slate-500 cursor-not-allowed'
                    : 'bg-white border-teal-700 text-teal-900 hover:bg-teal-50'
              }`}
            >
              {isProcessing ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Listening &amp; Replying...</span>
                </>
              ) : isRecording ? (
                <>
                  <Square className="w-4 h-4 fill-current" />
                  <span>Stop &amp; Send ({formatSec(seconds)})</span>
                </>
              ) : (
                <>
                  <Mic className="w-5 h-5" />
                  <span>Tap to Speak</span>
                </>
              )}
            </button>
          )}

          {/* Waveform Bars */}
          <div
            aria-hidden="true"
            className="flex items-center gap-1 h-14 px-3 rounded-2xl bg-slate-50 border border-slate-200"
          >
            {bars.map((h, idx) => (
              <div
                key={idx}
                className={`w-1 rounded-full transition-all duration-100 ${
                  liveCallState === 'active' || isRecording || liveAiSpeaking || isPlayingTts
                    ? 'bg-teal-600'
                    : 'bg-slate-300'
                }`}
                style={{ height: `${Math.max(10, Math.round((h / 100) * 36))}px` }}
              />
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmitForm} className="flex-1 flex items-center gap-2">
          <input
            type="text"
            readOnly={isRecording}
            value={
              liveCallState === 'active'
                ? livePreview || typedInput
                : isRecording
                  ? livePreview || 'Listening in your language...'
                  : typedInput
            }
            onChange={(e) => setTypedInput(e.target.value)}
            placeholder={
              liveCallState === 'active'
                ? 'Live call active — speak aloud or type a message...'
                : 'Speak or type e.g. "నాకు జ్వరం ఉంది, దగ్గరలో డాక్టర్ అపాయింట్మెంట్ కావాలి"'
            }
            className="w-full min-h-[56px] px-4 text-sm bg-slate-50 border border-slate-200 rounded-2xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700 focus:bg-white transition-colors"
          />
          <button
            type="submit"
            disabled={isRecording || isProcessing || !typedInput.trim()}
            className="min-h-[56px] px-5 inline-flex items-center justify-center gap-2 rounded-2xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 transition-colors shrink-0 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Ask</span>
          </button>
        </form>
      </div>

      {/* Quick Sample Regional Voice Prompts */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-500 mr-1">Try speaking / tap sample:</span>
        {VOICE_SAMPLE_PROMPTS.map((sample) => (
          <button
            key={sample.id}
            type="button"
            disabled={isRecording || isProcessing || liveCallState !== 'idle'}
            onClick={() => {
              onUnlockAudio();
              void onSubmitText(sample.text, sample.lang);
            }}
            className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-teal-50 hover:text-teal-900 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            title={sample.text}
          >
            {sample.tag}
          </button>
        ))}
      </div>

      {/* Error / Mic Notice */}
      {(errorMessage || micNotice) && (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-start justify-between gap-3 text-sm text-red-800"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
            <span>{errorMessage || micNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              onClearError();
              setMicNotice(null);
            }}
            className="text-xs font-semibold text-red-700 hover:underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Conversational Thread (Latest Exchanges) */}
      {conversation.length > 0 && (
        <div className="pt-4 border-t border-slate-100 space-y-3 max-h-[280px] overflow-y-auto">
          {conversation.slice(-6).map((msg) => (
            <div
              key={msg.id}
              className={`p-3.5 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                msg.role === 'user'
                  ? 'bg-slate-50 border border-slate-200'
                  : 'bg-teal-50/70 border border-teal-100'
              }`}
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <span className="font-semibold text-slate-800">
                    {msg.role === 'user' ? 'Patient Said' : 'VoiceCare Assistant'}
                  </span>
                  {msg.languageLabel && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{msg.languageLabel}</span>
                    </>
                  )}
                </div>
                <p className="text-sm font-medium text-slate-900">{msg.text}</p>
                {msg.englishText && msg.englishText !== msg.text && (
                  <p className="text-xs text-slate-600">English: {msg.englishText}</p>
                )}
              </div>

              {msg.role === 'assistant' && (
                <button
                  type="button"
                  disabled={isPlayingTts}
                  onClick={() => {
                    onUnlockAudio();
                    void onReplayAudio(msg.text, preferredLanguage);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-medium text-teal-900 bg-white border border-teal-200 hover:bg-teal-50 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{isPlayingTts ? 'Speaking...' : 'Hear Reply'}</span>
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
