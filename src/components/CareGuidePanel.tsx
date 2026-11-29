import React from 'react';
import { Play, ShieldAlert, Mic } from 'lucide-react';
import { CareGuidance, SupportedLanguage } from '../types/voicecare';

interface CareGuidePanelProps {
  activeGuidance: CareGuidance | null;
  preferredLanguage: SupportedLanguage;
  isPlayingTts: boolean;
  onReplayAudio: (text: string) => void;
  onAskCareTopic: (prompt: string, lang: SupportedLanguage) => void;
}

const CARE_TOPIC_PROMPTS: Array<{
  title: string;
  subtitle: string;
  lang: SupportedLanguage;
  prompt: string;
}> = [
  {
    title: 'Fever & ORS Hydration (Telugu)',
    subtitle: 'జ్వరం తగ్గే వరకు ఇంట్లో జాగ్రత్తలు మరియు ORS తయారీ',
    lang: 'te',
    prompt: 'జ్వరం తగ్గే వరకు ఇంట్లో ఏ జాగ్రత్తలు తీసుకోవాలి మరియు ORS ఎలా తాగాలి?',
  },
  {
    title: 'Medicine After Food vs Empty Stomach (Hindi)',
    subtitle: 'दवाई खाने से पहले या बाद में कब और कैसे लेनी चाहिए?',
    lang: 'hi',
    prompt: 'दवाई खाने के बाद या खाली पेट कब लेनी चाहिए, सरल भाषा में समझाएं।',
  },
  {
    title: 'Blood Pressure Daily Care (Tamil)',
    subtitle: 'ரத்த அழுத்தம் கட்டுக்குள் இருக்க வீட்டில் செய்ய வேண்டியவை',
    lang: 'ta',
    prompt: 'உயர் ரத்த அழுத்தம் உள்ளவர்கள் தினமும் என்ன உணவு மற்றும் முன்னெச்சரிக்கை எடுக்க வேண்டும்?',
  },
  {
    title: 'Child Dehydration & Diarrhea Care (English)',
    subtitle: 'Safe home fluids & warning signs for parents',
    lang: 'en',
    prompt: 'Explain simple home hydration steps for a child with mild diarrhea and when to see a doctor.',
  },
];

export const CareGuidePanel: React.FC<CareGuidePanelProps> = ({
  activeGuidance,
  isPlayingTts,
  onReplayAudio,
  onAskCareTopic,
}) => {
  return (
    <section aria-label="Healthcare & Medicine Voice Guide" className="space-y-5">
      {/* Topic Selector */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Understand Care &amp; Medicine Instructions in Your Language
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            Speak any question about fever care, ORS mixing, medicine timing, or BP/diabetes diet — or tap a common guide below.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {CARE_TOPIC_PROMPTS.map((topic) => (
            <button
              key={topic.title}
              type="button"
              onClick={() => onAskCareTopic(topic.prompt, topic.lang)}
              className="text-left p-4 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-teal-50 hover:border-teal-200 transition-colors flex items-start justify-between gap-3 cursor-pointer"
            >
              <div className="space-y-1">
                <div className="text-sm font-semibold text-slate-900">{topic.title}</div>
                <div className="text-xs text-slate-600">{topic.subtitle}</div>
              </div>
              <Mic className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
            </button>
          ))}
        </div>
      </div>

      {/* Rendered Guidance Card */}
      {activeGuidance ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h3 className="font-display text-xl font-semibold text-slate-900">{activeGuidance.title}</h3>
              <p className="text-sm text-slate-600 mt-1">{activeGuidance.summary}</p>
            </div>
            <button
              type="button"
              disabled={isPlayingTts}
              onClick={() =>
                onReplayAudio(
                  `${activeGuidance.title}. ${activeGuidance.summary} ${activeGuidance.steps.join('. ')}`
                )
              }
              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-4 h-4" />
              <span>{isPlayingTts ? 'Reading Aloud...' : 'Listen to Instructions'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-900">Step-by-Step Care</h4>
              <ol className="list-decimal list-inside space-y-2 text-sm text-slate-700">
                {activeGuidance.steps.map((s, idx) => (
                  <li key={idx}>{s}</li>
                ))}
              </ol>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-emerald-800">Do’s (Recommended)</h4>
              <ul className="space-y-2 text-sm text-slate-700">
                {activeGuidance.dos.map((d, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="text-emerald-700 font-bold">✓</span>
                    <span>{d}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-red-700">Don’ts (Avoid)</h4>
              <ul className="space-y-2 text-sm text-slate-700">
                {activeGuidance.donts.map((d, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="text-red-600 font-bold">✕</span>
                    <span>{d}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-amber-800 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-950 space-y-1">
              <div className="font-semibold">When to Visit a Doctor Immediately</div>
              <p>{activeGuidance.whenToSeeDoctor}</p>
              <p className="text-amber-800 pt-1">
                Educational guidance only — this does not replace a qualified doctor’s examination or prescription.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-600">
          Select a care topic above or ask a question with the microphone to hear step-by-step instructions in your language.
        </div>
      )}
    </section>
  );
};
