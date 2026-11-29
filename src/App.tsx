import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RURAL_LOCATION_HUBS,
  SEED_APPOINTMENTS,
  SEED_FAMILY_MEMBERS,
} from './data/voicecareData';
import {
  AppointmentBooking,
  CareGuidance,
  ClinicSlot,
  ConversationMessage,
  DiscoveredClinic,
  FamilyMember,
  LocationHub,
  SupportedLanguage,
  UrgencyLevel,
  VoiceCareAction,
  WorkspaceTab,
} from './types/voicecare';
import { VoiceCareHero } from './components/VoiceCareHero';
import { ClinicMapExplorer } from './components/ClinicMapExplorer';
import { AppointmentsPanel } from './components/AppointmentsPanel';
import { CareGuidePanel } from './components/CareGuidePanel';
import { AddFamilyModal } from './components/AddFamilyModal';
import {
  createOrResumePlaybackContext,
  playWavBase64ViaContext,
  speakBrowserFallback,
} from './lib/liveAudio';

const STORAGE_KEYS = {
  appointments: 'voicecare_appointments_v1',
  family: 'voicecare_family_v1',
  lang: 'voicecare_lang_v1',
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);
  const [mapsApiKey, setMapsApiKey] = useState<string>(
    import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''
  );

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('voice-care');
  const [preferredLanguage, setPreferredLanguage] = useState<SupportedLanguage>(() =>
    loadJson(STORAGE_KEYS.lang, 'te')
  );
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useState(true);

  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>(() =>
    loadJson(STORAGE_KEYS.family, SEED_FAMILY_MEMBERS)
  );
  const [selectedMemberId, setSelectedMemberId] = useState<string>(
    () => loadJson(STORAGE_KEYS.family, SEED_FAMILY_MEMBERS)[0]?.id || 'fam-self'
  );
  const [showAddMemberModal, setShowAddMemberModal] = useState(false);

  const [selectedHub, setSelectedHub] = useState<LocationHub>(RURAL_LOCATION_HUBS[0]);
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [clinics, setClinics] = useState<DiscoveredClinic[]>([]);
  const [selectedClinicId, setSelectedClinicId] = useState<string | null>(null);
  const [isLoadingClinics, setIsLoadingClinics] = useState(false);
  const [clinicsError, setClinicsError] = useState<string | null>(null);

  const [appointments, setAppointments] = useState<AppointmentBooking[]>(() =>
    loadJson(STORAGE_KEYS.appointments, SEED_APPOINTMENTS)
  );
  const [activeGuidance, setActiveGuidance] = useState<CareGuidance | null>(null);
  const [lastSymptomContext, setLastSymptomContext] = useState<{
    local: string;
    english: string;
  }>({
    local: 'సాధారణ వైద్య పరీక్ష',
    english: 'General consultation',
  });

  const [conversation, setConversation] = useState<ConversationMessage[]>([]);
  const [urgencyBanner, setUrgencyBanner] = useState<UrgencyLevel>('routine');
  const [isProcessingVoice, setIsProcessingVoice] = useState(false);
  const [isPlayingTts, setIsPlayingTts] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const playbackCtxRef = useRef<AudioContext | null>(null);
  const activeWavSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const voiceHeroRef = useRef<HTMLDivElement | null>(null);

  const unlockAudio = useCallback(() => {
    try {
      return createOrResumePlaybackContext(playbackCtxRef);
    } catch {
      return null;
    }
  }, []);

  // Listen for Google Maps Platform Demo Key quota errors (Tier 1 & Tier 2)
  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  // Load Maps API key config if not bundled via VITE_GOOGLE_MAPS_API_KEY
  useEffect(() => {
    if (mapsApiKey) return;
    fetch('/api/maps/config')
      .then((r) => r.json())
      .then((data: { apiKey?: string }) => {
        if (data.apiKey) setMapsApiKey(data.apiKey);
      })
      .catch(() => {});
  }, [mapsApiKey]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.appointments, JSON.stringify(appointments));
  }, [appointments]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.family, JSON.stringify(familyMembers));
  }, [familyMembers]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.lang, JSON.stringify(preferredLanguage));
  }, [preferredLanguage]);

  const fetchNearbyClinics = useCallback(
    async (opts?: { lat?: number; lng?: number; query?: string; locationName?: string }) => {
      setIsLoadingClinics(true);
      setClinicsError(null);
      try {
        const lat = opts?.lat ?? userCoords?.lat ?? selectedHub.lat;
        const lng = opts?.lng ?? userCoords?.lng ?? selectedHub.lng;
        const locationName =
          opts?.locationName ??
          (userCoords ? undefined : `${selectedHub.name}, ${selectedHub.state}`);

        const resp = await fetch('/api/clinics/nearby', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lat,
            lng,
            query: opts?.query,
            locationName,
          }),
        });

        const data = (await resp.json()) as {
          clinics?: DiscoveredClinic[];
          error?: string;
          quotaExceeded?: boolean;
        };

        if (resp.status === 429 || data.quotaExceeded) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }

        if (!resp.ok) {
          throw new Error(data.error || 'Could not retrieve nearby clinics.');
        }

        const list = data.clinics || [];
        setClinics(list);
        if (list.length > 0) {
          setSelectedClinicId(list[0].placeId);
        }
        return list;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Clinic lookup failed.';
        setClinicsError(msg);
        return [];
      } finally {
        setIsLoadingClinics(false);
      }
    },
    [selectedHub, userCoords]
  );

  // Initial clinic discovery on mount & when hub/coords change
  useEffect(() => {
    void fetchNearbyClinics();
  }, [fetchNearbyClinics]);

  const activeMember = useMemo(
    () => familyMembers.find((m) => m.id === selectedMemberId) || familyMembers[0],
    [familyMembers, selectedMemberId]
  );

  const confirmedAppointments = useMemo(
    () => appointments.filter((a) => a.status === 'Confirmed'),
    [appointments]
  );

  const stopActiveTts = useCallback(() => {
    if (activeWavSourceRef.current) {
      try {
        activeWavSourceRef.current.stop();
      } catch {
        // ignore
      }
      activeWavSourceRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setIsPlayingTts(false);
  }, []);

  const playTts = useCallback(
    async (text: string, lang: SupportedLanguage = preferredLanguage): Promise<boolean> => {
      if (!text.trim()) return false;
      stopActiveTts();

      const ctx = unlockAudio();
      setIsPlayingTts(true);
      try {
        const resp = await fetch('/api/voice/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as { audioBase64?: string; mimeType?: string };
          if (data.audioBase64 && ctx) {
            await playWavBase64ViaContext(ctx, data.audioBase64, activeWavSourceRef);
            setIsPlayingTts(false);
            return true;
          }
          if (data.audioBase64) {
            const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
            await new Promise<void>((resolve, reject) => {
              audio.onended = () => resolve();
              audio.onerror = () => reject(new Error('Audio element playback failed'));
              audio.play().catch(reject);
            });
            setIsPlayingTts(false);
            return true;
          }
        }
      } catch (err) {
        console.warn('Server TTS playback error, trying browser speech fallback:', err);
      }

      const fallbackOk = await speakBrowserFallback(text, lang);
      setIsPlayingTts(false);
      if (!fallbackOk) {
        setVoiceError(
          'Browser blocked or could not play audio. Tap "Hear Reply" or enable site sound to listen.'
        );
      }
      return fallbackOk;
    },
    [preferredLanguage, stopActiveTts, unlockAudio]
  );

  const createAppointmentRecord = (
    clinic: DiscoveredClinic,
    dateLabel: string,
    timeLabel: string,
    patient: FamilyMember,
    symptomsLocal: string,
    symptomsEnglish: string,
    lang: SupportedLanguage
  ): AppointmentBooking => {
    const tokenNumber = `VC-${Math.floor(110 + Math.random() * 880)}`;
    const newAppt: AppointmentBooking = {
      id: `appt-${Date.now()}`,
      tokenNumber,
      clinicPlaceId: clinic.placeId,
      clinicName: clinic.name,
      clinicAddress: clinic.address,
      clinicPhone: clinic.phone,
      directionsUri: clinic.directionsUri,
      doctorName: clinic.doctorName,
      specialty: clinic.specialty,
      patientId: patient.id,
      patientName: patient.name,
      patientRelation: patient.relation,
      appointmentDate: dateLabel,
      appointmentTime: timeLabel,
      symptomsLocal,
      symptomsEnglish,
      language: lang,
      status: 'Confirmed',
      createdAt: new Date().toISOString(),
    };
    setAppointments((prev) => [newAppt, ...prev]);
    return newAppt;
  };

  const handleBookSlotClick = (clinic: DiscoveredClinic, slot: ClinicSlot) => {
    const booked = createAppointmentRecord(
      clinic,
      slot.dateLabel,
      slot.time,
      activeMember,
      lastSymptomContext.local,
      lastSymptomContext.english,
      preferredLanguage
    );

    const confirmTextByLang: Record<SupportedLanguage, string> = {
      te: `మీ అపాయింట్మెంట్ ${booked.appointmentDate} ${booked.appointmentTime} కు ${booked.clinicName} లో బుక్ అయింది. టోకెన్ నంబర్ ${booked.tokenNumber}.`,
      hi: `आपका अपॉइंटमेंट ${booked.appointmentDate} ${booked.appointmentTime} बजे ${booked.clinicName} में बुक हो गया है। टोकन नंबर ${booked.tokenNumber}।`,
      ta: `உங்கள் நேரம் ${booked.appointmentDate} ${booked.appointmentTime} மணிக்கு ${booked.clinicName} இல் பதிவு செய்யப்பட்டது. டோக்கன் எண் ${booked.tokenNumber}.`,
      kn: `ನಿಮ್ಮ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ${booked.appointmentDate} ${booked.appointmentTime} ಕ್ಕೆ ${booked.clinicName} ನಲ್ಲಿ ಬುಕ್ ಆಗಿದೆ. ಟೋಕನ್ ${booked.tokenNumber}.`,
      mr: `तुमची अपॉइंटमेंट ${booked.appointmentDate} ${booked.appointmentTime} वाजता ${booked.clinicName} येथे बुक झाली आहे. टोकन ${booked.tokenNumber}.`,
      bn: `আপনার অ্যাপয়েন্টমেন্ট ${booked.appointmentDate} ${booked.appointmentTime} টায় ${booked.clinicName}-এ বুক হয়েছে। টোকেন ${booked.tokenNumber}।`,
      en: `Your appointment is confirmed at ${booked.clinicName} for ${booked.appointmentDate} at ${booked.appointmentTime}. Token ${booked.tokenNumber}.`,
    };

    const reply = confirmTextByLang[preferredLanguage] || confirmTextByLang.en;
    setConversation((prev) => [
      ...prev,
      {
        id: `msg-${Date.now()}`,
        role: 'assistant',
        text: reply,
        englishText: `Booked ${booked.clinicName} · ${booked.appointmentDate}, ${booked.appointmentTime} (Token ${booked.tokenNumber})`,
        languageLabel: 'Booking Confirmed',
        timestamp: new Date().toISOString(),
      },
    ]);
    setActiveTab('appointments');
    if (voiceReplyEnabled) {
      unlockAudio();
      void playTts(reply, preferredLanguage);
    }
  };

  const handleVoiceAction = async (action: VoiceCareAction) => {
    if (action.detectedLanguage) {
      setPreferredLanguage(action.detectedLanguage);
    }
    setUrgencyBanner(action.urgency || 'routine');

    if (action.symptomSummaryEnglish) {
      setLastSymptomContext({
        local: action.transcript,
        english: action.symptomSummaryEnglish,
      });
    }

    setConversation((prev) => [
      ...prev,
      {
        id: `u-${Date.now()}`,
        role: 'user',
        text: action.transcript,
        languageLabel: action.languageLabel,
        timestamp: new Date().toISOString(),
      },
      {
        id: `a-${Date.now() + 1}`,
        role: 'assistant',
        text: action.spokenReply,
        englishText: action.englishTranslation,
        languageLabel: action.languageLabel,
        urgency: action.urgency,
        timestamp: new Date().toISOString(),
      },
    ]);

    if (action.intent === 'find_clinics' && action.searchQuery) {
      await fetchNearbyClinics({ query: action.searchQuery });
    } else if (action.intent === 'book_appointment') {
      let availableClinics = clinics;
      if (availableClinics.length === 0) {
        availableClinics = await fetchNearbyClinics();
      }
      if (availableClinics.length > 0) {
        let target = availableClinics[0];
        if (typeof action.targetClinicIndex === 'number' && availableClinics[action.targetClinicIndex]) {
          target = availableClinics[action.targetClinicIndex];
        } else if (action.targetClinicName) {
          const norm = action.targetClinicName.toLowerCase();
          const matched = availableClinics.find((c) => c.name.toLowerCase().includes(norm));
          if (matched) target = matched;
        }

        let patient = activeMember;
        if (action.patientName) {
          const pNorm = action.patientName.toLowerCase();
          const matchedMember = familyMembers.find(
            (m) => m.name.toLowerCase().includes(pNorm) || m.relation.toLowerCase().includes(pNorm)
          );
          if (matchedMember) {
            patient = matchedMember;
            setSelectedMemberId(matchedMember.id);
          }
        }

        createAppointmentRecord(
          target,
          action.appointmentDate || 'Tomorrow',
          action.appointmentTime || '10:00 AM',
          patient,
          lastSymptomContext.local || action.transcript,
          action.symptomSummaryEnglish || lastSymptomContext.english,
          action.detectedLanguage || preferredLanguage
        );
        setSelectedClinicId(target.placeId);
      }
    } else if (action.intent === 'care_instruction' && action.careGuidance) {
      setActiveGuidance(action.careGuidance);
      setActiveTab('care-guide');
    } else if (action.intent === 'cancel_appointment') {
      const firstConfirmed = appointments.find((a) => a.status === 'Confirmed');
      if (firstConfirmed) {
        setAppointments((prev) =>
          prev.map((a) => (a.id === firstConfirmed.id ? { ...a, status: 'Cancelled' } : a))
        );
      }
    } else if (action.intent === 'check_appointments') {
      setActiveTab('appointments');
    }

    if (voiceReplyEnabled && action.spokenReply) {
      await playTts(action.spokenReply, action.detectedLanguage || preferredLanguage);
    }
  };

  const handleLiveTranscriptMessage = useCallback(
    (role: 'user' | 'assistant', text: string) => {
      const clean = text.trim();
      if (!clean) return;
      setConversation((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.role === role && last.id.startsWith('live-')) {
          const updated = [...prev];
          updated[updated.length - 1] = {
            ...last,
            text: `${last.text} ${clean}`.replace(/\s+/g, ' ').trim(),
          };
          return updated;
        }
        return [
          ...prev,
          {
            id: `live-${role}-${Date.now()}`,
            role,
            text: clean,
            languageLabel: 'Live Voice Call',
            timestamp: new Date().toISOString(),
          },
        ];
      });
    },
    []
  );

  const handleLiveClinicsUpdated = useCallback((updatedClinics: DiscoveredClinic[]) => {
    setClinics(updatedClinics);
    if (updatedClinics.length > 0) {
      setSelectedClinicId(updatedClinics[0].placeId);
    }
  }, []);

  const handleLiveBookingCreated = useCallback(
    (booking: {
      tokenNumber: string;
      clinicPlaceId?: string;
      clinicName: string;
      appointmentDate: string;
      appointmentTime: string;
      patientName?: string;
      symptomSummaryEnglish?: string;
    }) => {
      const matchedClinic =
        clinics.find((c) => c.placeId === booking.clinicPlaceId) ||
        clinics.find((c) => c.name.toLowerCase() === booking.clinicName.toLowerCase()) ||
        clinics[0];

      let patient = activeMember;
      if (booking.patientName) {
        const norm = booking.patientName.toLowerCase();
        const found = familyMembers.find(
          (m) => m.name.toLowerCase().includes(norm) || m.relation.toLowerCase().includes(norm)
        );
        if (found) {
          patient = found;
          setSelectedMemberId(found.id);
        }
      }

      const newAppt: AppointmentBooking = {
        id: `appt-${Date.now()}`,
        tokenNumber: booking.tokenNumber,
        clinicPlaceId: matchedClinic?.placeId || booking.clinicPlaceId || 'live-clinic',
        clinicName: matchedClinic?.name || booking.clinicName,
        clinicAddress: matchedClinic?.address || selectedHub.name,
        clinicPhone: matchedClinic?.phone,
        directionsUri: matchedClinic?.directionsUri,
        doctorName: matchedClinic?.doctorName || 'Duty Doctor',
        specialty: matchedClinic?.specialty || 'General Consultation',
        patientId: patient.id,
        patientName: patient.name,
        patientRelation: patient.relation,
        appointmentDate: booking.appointmentDate,
        appointmentTime: booking.appointmentTime,
        symptomsLocal: booking.symptomSummaryEnglish || 'Live voice consultation',
        symptomsEnglish: booking.symptomSummaryEnglish || 'Live voice consultation',
        language: preferredLanguage,
        status: 'Confirmed',
        createdAt: new Date().toISOString(),
      };
      setAppointments((prev) => [newAppt, ...prev]);
      if (matchedClinic) {
        setSelectedClinicId(matchedClinic.placeId);
      }
    },
    [activeMember, clinics, familyMembers, preferredLanguage, selectedHub.name]
  );

  const sendVoiceTurn = async (payload: {
    audioBase64?: string;
    mimeType?: string;
    transcript?: string;
    langOverride?: SupportedLanguage;
  }): Promise<boolean> => {
    unlockAudio();
    setVoiceError(null);
    setIsProcessingVoice(true);
    try {
      const resp = await fetch('/api/voice/converse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: payload.audioBase64,
          mimeType: payload.mimeType,
          transcript: payload.transcript,
          preferredLanguage: payload.langOverride || preferredLanguage,
          locationName: userCoords
            ? `GPS (${userCoords.lat.toFixed(3)}, ${userCoords.lng.toFixed(3)})`
            : `${selectedHub.name}, ${selectedHub.state}`,
          discoveredClinics: clinics.slice(0, 6).map((c) => ({
            placeId: c.placeId,
            name: c.name,
            distanceKm: c.distanceKm,
            doctorName: c.doctorName,
            specialty: c.specialty,
            estimatedWaitMins: c.estimatedWaitMins,
            slots: c.slots.map((s) => ({ dateLabel: s.dateLabel, time: s.time })),
          })),
          familyMembers,
          activeAppointments: confirmedAppointments,
          conversationHistory: conversation.slice(-4).map((m) => ({
            role: m.role,
            text: m.text,
          })),
        }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Voice assistant could not respond.');
      }
      await handleVoiceAction(data as VoiceCareAction);
      return true;
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Unable to process voice request.');
      return false;
    } finally {
      setIsProcessingVoice(false);
    }
  };

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      setClinicsError('GPS location is not supported in this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserCoords(coords);
        void fetchNearbyClinics({ lat: coords.lat, lng: coords.lng });
      },
      () => {
        setClinicsError('Location permission denied. Using selected town hub instead.');
      }
    );
  };

  const nextConfirmed = confirmedAppointments[0] || null;

  return (
    <div className="min-h-screen bg-[#F4F7F6] text-slate-900 flex flex-col">
      {/* Required Google Maps Demo Key Quota Banner (Section 8 Case A) */}
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm no-print">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 no-print">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('voice-care');
            }}
            className="font-display text-xl font-bold tracking-tight text-teal-800 whitespace-nowrap shrink-0"
          >
            VoiceCare
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium" aria-label="Main navigation">
            {(
              [
                { id: 'voice-care', label: 'Voice Desk' },
                { id: 'clinics-map', label: 'Nearby Clinics' },
                { id: 'appointments', label: 'Appointments' },
                { id: 'care-guide', label: 'Care Guide' },
              ] as const
            ).map((nav) => (
              <button
                key={nav.id}
                type="button"
                onClick={() => setActiveTab(nav.id)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                  activeTab === nav.id
                    ? 'text-slate-900 border-teal-700'
                    : 'text-slate-500 border-transparent hover:text-slate-900'
                }`}
              >
                {nav.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => {
                setActiveTab('voice-care');
                voiceHeroRef.current?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Book by Voice
            </button>
          </div>
        </div>

        {/* Mobile Tab Strip */}
        <div className="md:hidden border-t border-slate-100 px-4 py-2 flex items-center gap-2 overflow-x-auto">
          {(
            [
              { id: 'voice-care', label: 'Voice Desk' },
              { id: 'clinics-map', label: 'Clinics' },
              { id: 'appointments', label: 'Visits' },
              { id: 'care-guide', label: 'Care Guide' },
            ] as const
          ).map((nav) => (
            <button
              key={nav.id}
              type="button"
              onClick={() => setActiveTab(nav.id)}
              className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === nav.id ? 'bg-teal-700 text-white' : 'text-slate-600 bg-slate-100'
              }`}
            >
              {nav.label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Content Container */}
      <main id="top" className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Dominant Voice Anchor */}
        <div ref={voiceHeroRef} className="no-print">
          <VoiceCareHero
            preferredLanguage={preferredLanguage}
            onLanguageChange={setPreferredLanguage}
            voiceReplyEnabled={voiceReplyEnabled}
            onToggleVoiceReply={() => {
              unlockAudio();
              setVoiceReplyEnabled((v) => !v);
            }}
            familyMembers={familyMembers}
            selectedMemberId={selectedMemberId}
            onSelectMember={setSelectedMemberId}
            onOpenAddMember={() => setShowAddMemberModal(true)}
            isProcessing={isProcessingVoice}
            isPlayingTts={isPlayingTts}
            errorMessage={voiceError}
            onClearError={() => setVoiceError(null)}
            conversation={conversation}
            urgencyBanner={urgencyBanner}
            locationName={
              userCoords
                ? `GPS (${userCoords.lat.toFixed(3)}, ${userCoords.lng.toFixed(3)})`
                : `${selectedHub.name}, ${selectedHub.state}`
            }
            userCoords={userCoords}
            discoveredClinics={clinics}
            activeAppointments={confirmedAppointments}
            playbackCtxRef={playbackCtxRef}
            onUnlockAudio={unlockAudio}
            onStopTts={stopActiveTts}
            onSubmitAudio={(audioBase64, mimeType) => sendVoiceTurn({ audioBase64, mimeType })}
            onSubmitText={(text, langOverride) => sendVoiceTurn({ transcript: text, langOverride })}
            onReplayAudio={(text, lang) => playTts(text, lang)}
            onLiveTranscript={handleLiveTranscriptMessage}
            onLiveClinicsUpdated={handleLiveClinicsUpdated}
            onLiveAppointmentBooked={handleLiveBookingCreated}
            onLiveEmergencyAlert={() => setUrgencyBanner('emergency_red_flag')}
          />
        </div>

        {/* 4-Column Quick Overview Strip */}
        <section
          aria-label="Care Overview"
          className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-2xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 no-print"
        >
          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">Nearby Clinics</div>
            <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900 mt-1">
              {clinics.length}
            </div>
            <div className="text-xs text-slate-500 mt-1 truncate">
              {userCoords ? 'Near GPS location' : selectedHub.name}
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">Next Confirmed Visit</div>
            <div className="text-lg font-semibold text-teal-800 mt-1.5 truncate">
              {nextConfirmed
                ? `${nextConfirmed.appointmentDate}, ${nextConfirmed.appointmentTime}`
                : 'No visit booked'}
            </div>
            <div className="text-xs text-slate-500 mt-1 truncate">
              {nextConfirmed ? `${nextConfirmed.clinicName} · ${nextConfirmed.tokenNumber}` : 'Speak or pick a slot'}
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">Supported Languages</div>
            <div className="text-lg font-semibold text-slate-900 mt-1.5">Telugu · Hindi · Tamil +4</div>
            <div className="text-xs text-slate-500 mt-1">Voice-first · Zero typing needed</div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">Active Patient Profile</div>
            <div className="text-lg font-semibold text-slate-900 mt-1.5 truncate">{activeMember.name}</div>
            <div className="text-xs text-slate-500 mt-1 truncate">
              {activeMember.relation}, {activeMember.age}y · {activeMember.conditions || 'Healthy'}
            </div>
          </div>
        </section>

        {/* Workspace Section */}
        {activeTab === 'appointments' ? (
          <AppointmentsPanel
            appointments={appointments}
            onCancelAppointment={(id) =>
              setAppointments((prev) =>
                prev.map((a) => (a.id === id ? { ...a, status: 'Cancelled' } : a))
              )
            }
            onCompleteAppointment={(id) =>
              setAppointments((prev) =>
                prev.map((a) => (a.id === id ? { ...a, status: 'Completed' } : a))
              )
            }
            onQuickVoiceBook={() =>
              void sendVoiceTurn({
                transcript: 'మొదటి క్లినిక్ లో రేపు ఉదయం 10 గంటలకు అపాయింట్మెంట్ బుక్ చేయండి.',
                langOverride: 'te',
              })
            }
          />
        ) : activeTab === 'care-guide' ? (
          <CareGuidePanel
            activeGuidance={activeGuidance}
            preferredLanguage={preferredLanguage}
            isPlayingTts={isPlayingTts}
            onReplayAudio={(text) => {
              unlockAudio();
              void playTts(text, preferredLanguage);
            }}
            onAskCareTopic={(prompt, lang) => {
              unlockAudio();
              void sendVoiceTurn({ transcript: prompt, langOverride: lang });
            }}
          />
        ) : (
          <div className="space-y-6">
            <ClinicMapExplorer
              mapsApiKey={mapsApiKey}
              selectedHub={selectedHub}
              onSelectHub={(hub) => {
                setUserCoords(null);
                setSelectedHub(hub);
              }}
              userCoords={userCoords}
              onUseMyLocation={handleUseMyLocation}
              clinics={clinics}
              selectedClinicId={selectedClinicId}
              onSelectClinic={setSelectedClinicId}
              isLoadingClinics={isLoadingClinics}
              clinicsError={clinicsError}
              onSearchClinics={(q) => void fetchNearbyClinics({ query: q })}
              onBookSlot={handleBookSlotClick}
            />

            {activeTab === 'voice-care' && (
              <AppointmentsPanel
                appointments={appointments}
                onCancelAppointment={(id) =>
                  setAppointments((prev) =>
                    prev.map((a) => (a.id === id ? { ...a, status: 'Cancelled' } : a))
                  )
                }
                onCompleteAppointment={(id) =>
                  setAppointments((prev) =>
                    prev.map((a) => (a.id === id ? { ...a, status: 'Completed' } : a))
                  )
                }
                onQuickVoiceBook={() =>
                  void sendVoiceTurn({
                    transcript: 'మొదటి క్లినిక్ లో రేపు ఉదయం 10 గంటలకు అపాయింట్మెంట్ బుక్ చేయండి.',
                    langOverride: 'te',
                  })
                }
              />
            )}
          </div>
        )}
      </main>

      {showAddMemberModal && (
        <AddFamilyModal
          defaultLang={preferredLanguage}
          onSave={(member) => {
            const newMember: FamilyMember = {
              id: `fam-${Date.now()}`,
              ...member,
            };
            setFamilyMembers((prev) => [...prev, newMember]);
            setSelectedMemberId(newMember.id);
          }}
          onClose={() => setShowAddMemberModal(false)}
        />
      )}
    </div>
  );
}
