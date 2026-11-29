import 'dotenv/config';
import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  FunctionDeclaration,
  GoogleGenAI,
  LiveServerMessage,
  Modality,
  Type,
} from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function createGeminiClient(apiVersion?: string) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      ...(apiVersion ? { apiVersion } : {}),
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function wrapPcm16AsWav(pcmBuffer: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const byteRate = sampleRate * channels * 2;
  const blockAlign = channels * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

function getMapsApiKey(): string {
  return process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '';
}

function getFriendlyGeminiError(err: unknown): { status: number; message: string } {
  let raw = '';
  if (err instanceof Error) {
    raw = err.message;
  } else if (err && typeof err === 'object') {
    const obj = err as { message?: unknown; error?: { message?: unknown }; reason?: unknown };
    if (typeof obj.message === 'string' && obj.message) raw = obj.message;
    else if (typeof obj.error?.message === 'string' && obj.error.message) raw = obj.error.message;
    else if (typeof obj.reason === 'string' && obj.reason) raw = obj.reason;
    else {
      try {
        raw = JSON.stringify(err);
      } catch {
        raw = String(err);
      }
    }
  } else {
    raw = String(err);
  }
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string; code?: number } };
    if (parsed?.error?.message) {
      raw = parsed.error.message;
    }
  } catch {
    // keep raw message
  }
  if (raw.includes('GEMINI_API_KEY is not configured')) {
    return { status: 500, message: 'Gemini API key is missing. Add GEMINI_API_KEY in Settings > Secrets.' };
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403') || raw.includes('401')) {
    return { status: 403, message: 'Gemini API key is invalid or unauthorized. Please check Settings > Secrets.' };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return { status: 429, message: 'Gemini API rate limit reached. Please wait a moment and try again.' };
  }
  if (raw.includes('UNAVAILABLE') || raw.includes('503') || raw.includes('high demand')) {
    return { status: 503, message: 'The voice AI model is temporarily busy. Please try again in a few seconds.' };
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    return { status: 404, message: `Gemini Live/Model unavailable: ${raw}` };
  }
  return { status: 500, message: raw || 'Voice processing failed.' };
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('high demand');
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isTransientError(err) || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, attempt * 650));
    }
  }
  throw lastErr;
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

function hashSeed(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) >>> 0;
  }
  return h;
}

function buildClinicOperationalOverlay(placeId: string, placeName: string, primaryType?: string) {
  const seed = hashSeed(placeId + placeName);
  const doctors = [
    'Dr. S. Venkateswara Rao (MBBS)',
    'Dr. K. Padmavathi (General Physician)',
    'Dr. A. Narasimha Murthy (MD)',
    'Dr. R. Anitha (Family Medicine)',
    'Dr. M. Suresh Babu (MBBS, DCH)',
    'Dr. P. Lakshmi Narayana (General & Fever)',
  ];
  const isGovtOrPhc =
    /primary health|phc|government|govt|area hospital|community|chc/i.test(placeName);
  const doctorName = doctors[seed % doctors.length];
  const estimatedWaitMins = 10 + (seed % 5) * 5;
  const consultationFee = isGovtOrPhc ? 'Free / ₹10 (PHC)' : `₹${150 + (seed % 4) * 50}`;
  const specialty =
    primaryType === 'hospital'
      ? 'Multi-Specialty & OPD'
      : isGovtOrPhc
        ? 'Primary Health & Maternal Care'
        : 'General Clinic & Fever Care';

  const slots = [
    { id: `${placeId}-s1`, dateLabel: 'Today', time: '05:30 PM', doctorName, available: seed % 3 !== 0 },
    { id: `${placeId}-s2`, dateLabel: 'Tomorrow', time: '09:30 AM', doctorName, available: true },
    { id: `${placeId}-s3`, dateLabel: 'Tomorrow', time: '10:00 AM', doctorName, available: true },
    { id: `${placeId}-s4`, dateLabel: 'Tomorrow', time: '11:30 AM', doctorName, available: true },
  ];

  return { specialty, doctorName, estimatedWaitMins, consultationFee, slots };
}

interface GooglePlaceItem {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  shortFormattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  rating?: number;
  userRatingCount?: number;
  currentOpeningHours?: { openNow?: boolean };
  nationalPhoneNumber?: string;
  googleMapsUri?: string;
  googleMapsLinks?: { directionsUri?: string };
  primaryType?: string;
  primaryTypeDisplayName?: { text?: string };
}

async function fetchNearbyClinicsFromPlaces(opts: {
  lat?: number;
  lng?: number;
  query?: string;
  locationName?: string;
}) {
  const apiKey = getMapsApiKey();
  if (!apiKey) {
    const err = new Error('Google Maps API key is not configured.') as Error & { status?: number };
    err.status = 500;
    throw err;
  }

  const centerLat = typeof opts.lat === 'number' ? opts.lat : 16.2428;
  const centerLng = typeof opts.lng === 'number' ? opts.lng : 80.6400;

  const fieldMask = [
    'places.id',
    'places.displayName',
    'places.formattedAddress',
    'places.shortFormattedAddress',
    'places.location',
    'places.rating',
    'places.userRatingCount',
    'places.currentOpeningHours',
    'places.nationalPhoneNumber',
    'places.googleMapsUri',
    'places.googleMapsLinks',
    'places.primaryType',
    'places.primaryTypeDisplayName',
  ].join(',');

  let places: GooglePlaceItem[] = [];

  if (opts.query && opts.query.trim()) {
    const textQuery = opts.locationName
      ? `${opts.query.trim()} near ${opts.locationName}`
      : opts.query.trim();

    const resp = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': fieldMask,
        'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
      },
      body: JSON.stringify({
        textQuery,
        pageSize: 10,
        regionCode: 'in',
        locationBias: {
          circle: {
            center: { latitude: centerLat, longitude: centerLng },
            radius: 25000.0,
          },
        },
      }),
    });

    const data = (await resp.json()) as {
      places?: GooglePlaceItem[];
      error?: { code?: number; status?: string; message?: string };
    };

    if (!resp.ok) {
      const err = new Error(data.error?.message || `Places search failed (${resp.status})`) as Error & {
        status?: number;
        quotaExceeded?: boolean;
      };
      err.status = resp.status;
      err.quotaExceeded = resp.status === 429 || data.error?.status === 'RESOURCE_EXHAUSTED';
      throw err;
    }

    places = data.places || [];
  } else {
    const resp = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': fieldMask,
        'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
      },
      body: JSON.stringify({
        includedTypes: ['medical_clinic', 'doctor', 'hospital'],
        maxResultCount: 10,
        rankPreference: 'DISTANCE',
        regionCode: 'in',
        locationRestriction: {
          circle: {
            center: { latitude: centerLat, longitude: centerLng },
            radius: 20000.0,
          },
        },
      }),
    });

    const data = (await resp.json()) as {
      places?: GooglePlaceItem[];
      error?: { code?: number; status?: string; message?: string };
    };

    if (!resp.ok) {
      const err = new Error(
        data.error?.message || `Nearby clinics search failed (${resp.status})`
      ) as Error & {
        status?: number;
        quotaExceeded?: boolean;
      };
      err.status = resp.status;
      err.quotaExceeded = resp.status === 429 || data.error?.status === 'RESOURCE_EXHAUSTED';
      throw err;
    }

    places = data.places || [];
  }

  return places
    .filter((p) => p.id && p.location?.latitude !== undefined && p.location?.longitude !== undefined)
    .map((p) => {
      const placeId = p.id!;
      const name = p.displayName?.text || 'Medical Clinic';
      const pLat = p.location!.latitude!;
      const pLng = p.location!.longitude!;
      const overlay = buildClinicOperationalOverlay(placeId, name, p.primaryType);

      return {
        placeId,
        name,
        address:
          p.shortFormattedAddress || p.formattedAddress || 'Address available on Google Maps',
        lat: pLat,
        lng: pLng,
        distanceKm: haversineKm(centerLat, centerLng, pLat, pLng),
        rating: p.rating,
        userRatingCount: p.userRatingCount,
        isOpenNow: p.currentOpeningHours?.openNow,
        phone: p.nationalPhoneNumber,
        googleMapsUri: p.googleMapsUri,
        directionsUri:
          p.googleMapsLinks?.directionsUri ||
          `https://www.google.com/maps/dir/?api=1&destination=${pLat},${pLng}&destination_place_id=${placeId}`,
        primaryType: p.primaryTypeDisplayName?.text || p.primaryType || 'Clinic',
        ...overlay,
      };
    });
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'voicecare' });
  });

  app.get('/api/maps/config', (_req, res) => {
    res.json({ apiKey: getMapsApiKey() });
  });

  // Nearby clinic discovery via Google Maps Platform Places API (New)
  app.post('/api/clinics/nearby', async (req, res) => {
    try {
      const { lat, lng, query, locationName } = req.body as {
        lat?: number;
        lng?: number;
        query?: string;
        locationName?: string;
      };
      const clinics = await fetchNearbyClinicsFromPlaces({ lat, lng, query, locationName });
      return res.json({ clinics });
    } catch (err) {
      const typed = err as Error & { status?: number; quotaExceeded?: boolean };
      return res.status(typed.status || 500).json({
        error: typed.message || 'Unable to fetch nearby clinics.',
        quotaExceeded: Boolean(typed.quotaExceeded),
      });
    }
  });

  // VoiceCare Conversational Endpoint (Transcription + Multilingual Understanding + Booking/Guidance)
  app.post('/api/voice/converse', async (req, res) => {
    try {
      const {
        audioBase64,
        mimeType,
        transcript: inputTranscript,
        preferredLanguage = 'te',
        locationName = 'Tenali & Rural Guntur, Andhra Pradesh',
        discoveredClinics = [],
        familyMembers = [],
        activeAppointments = [],
        conversationHistory = [],
      } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        transcript?: string;
        preferredLanguage?: string;
        locationName?: string;
        discoveredClinics?: Array<{
          placeId: string;
          name: string;
          distanceKm: number;
          doctorName: string;
          specialty: string;
          estimatedWaitMins: number;
          slots: Array<{ dateLabel: string; time: string }>;
        }>;
        familyMembers?: Array<{ name: string; relation: string; age: number; conditions?: string }>;
        activeAppointments?: Array<{
          id: string;
          tokenNumber: string;
          clinicName: string;
          patientName: string;
          appointmentDate: string;
          appointmentTime: string;
          status: string;
        }>;
        conversationHistory?: Array<{ role: string; text: string }>;
      };

      const ai = createGeminiClient();
      let finalTranscript = (inputTranscript ?? '').trim();

      if (!finalTranscript && audioBase64 && mimeType) {
        const transcribeResp = await withRetry(
          () =>
            ai.models.generateContent({
              model: 'gemini-3.5-transcribe',
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType,
                      data: audioBase64,
                    },
                  },
                  {
                    text: 'Transcribe this Indian patient voice message verbatim in its native script (Telugu, Hindi, Tamil, Kannada, Marathi, Bengali, or English). Preserve symptoms, doctor/clinic preferences, dates, and times accurately.',
                  },
                ],
              },
            }),
          2
        );
        finalTranscript = (transcribeResp.text ?? '').trim();
      }

      if (!finalTranscript) {
        return res.status(400).json({
          error: 'Could not hear speech clearly. Please speak again or tap a sample voice request.',
        });
      }

      const systemInstruction = `You are VoiceCare, a compassionate, voice-first healthcare access assistant built for rural and semi-urban India (Andhra Pradesh and across India).
Users speak naturally in Telugu (తెలుగు), Hindi (हिंदी), Tamil (தமிழ்), Kannada, Marathi, Bengali, or English.

Current Patient Location Hub: ${locationName}
User's Selected UI Language Code (fallback if ambiguous): ${preferredLanguage}

Nearby Discovered Clinics (real places currently loaded):
${JSON.stringify(discoveredClinics.slice(0, 6))}

Family Profiles:
${JSON.stringify(familyMembers)}

Active Appointments:
${JSON.stringify(activeAppointments)}

Recent Conversation:
${JSON.stringify(conversationHistory.slice(-4))}

CRITICAL SAFETY & BEHAVIOR RULES:
1. Always respond in the SAME language the user just spoke (or preferredLanguage if unclear). Write "spokenReply" in natural, respectful spoken native script (e.g., Telugu script for Telugu, Devanagari for Hindi, Tamil script for Tamil) so it is warm and easy for rural/elderly patients to hear aloud! Also fill "englishTranslation" with a clear English translation.
2. EMERGENCY RED-FLAG TRIAGE: If the patient mentions chest pain, severe breathing difficulty, heavy uncontrolled bleeding, sudden weakness/slurred speech, poisoning, or unconsciousness:
   - Set intent = "emergency_alert" and urgency = "emergency_red_flag".
   - In spokenReply, urgently tell them in their language to call 108 or 112 immediately and visit the nearest hospital emergency desk right away. Do NOT prescribe medicine.
3. FINDING CLINICS ("find_clinics"):
   - When a patient describes routine/priority symptoms (e.g. fever, headache, cough, BP checkup, child illness) and asks for a doctor/clinic:
   - Extract "symptomSummaryEnglish", "specialtyNeeded" (e.g., "General Physician", "Pediatrician", "Primary Health Centre"), and "searchQuery" (e.g., "clinic doctor primary health centre" or specialist).
   - Reference the top 1-2 clinics from Nearby Discovered Clinics by name & distance if available, and politely ask which time works for them (e.g. "Tomorrow 10:00 AM") so they can confirm with one spoken sentence!
4. BOOKING APPOINTMENT ("book_appointment"):
   - When the user confirms booking (e.g. "Book tomorrow 10 AM", "రేపు ఉదయం 10 గంటలకు బుక్ చేయండి", "Book the first clinic"):
   - Set "targetClinicName" and/or "targetClinicIndex" (0-based index into discoveredClinics, default 0 if they say "nearest" or "first clinic").
   - Set "appointmentDate" (e.g. "Today" or "Tomorrow") and "appointmentTime" (e.g. "10:00 AM").
   - Match "patientName" from Family Profiles if they mention Amma/Mother/Father/Self (default to first family member if not specified).
   - Write a warm confirmation in spokenReply (e.g. in Telugu: "మీ అపాయింట్మెంట్ రేపు ఉదయం 10 గంటలకు బుక్ అయింది.").
5. HEALTHCARE & MEDICINE GUIDANCE ("care_instruction"):
   - When the patient asks about medicine usage, ORS, fever home care, diet, or prescription instructions:
   - Populate "careGuidance" completely in the patient's language (steps, dos, donts, whenToSeeDoctor). Keep language simple and non-jargon, and remind them to follow a doctor's prescription.
6. CHECK / CANCEL APPOINTMENTS ("check_appointments" or "cancel_appointment"):
   - Summarize active appointments or confirm cancellation clearly in spokenReply.`;

      const runParse = (modelName: string) =>
        ai.models.generateContent({
          model: modelName,
          contents: `Patient spoke: "${finalTranscript}"`,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                intent: {
                  type: Type.STRING,
                  description:
                    'One of: find_clinics, book_appointment, care_instruction, check_appointments, cancel_appointment, emergency_alert, general_reply',
                },
                transcript: { type: Type.STRING },
                detectedLanguage: {
                  type: Type.STRING,
                  description: 'One of: te, hi, ta, kn, mr, bn, en',
                },
                languageLabel: { type: Type.STRING },
                urgency: {
                  type: Type.STRING,
                  description: 'One of: routine, priority, emergency_red_flag',
                },
                symptomSummaryEnglish: { type: Type.STRING },
                specialtyNeeded: { type: Type.STRING },
                searchQuery: { type: Type.STRING },
                targetClinicName: { type: Type.STRING },
                targetClinicIndex: { type: Type.INTEGER },
                patientName: { type: Type.STRING },
                appointmentDate: { type: Type.STRING },
                appointmentTime: { type: Type.STRING },
                spokenReply: { type: Type.STRING },
                englishTranslation: { type: Type.STRING },
                careGuidance: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    language: { type: Type.STRING },
                    summary: { type: Type.STRING },
                    steps: { type: Type.ARRAY, items: { type: Type.STRING } },
                    dos: { type: Type.ARRAY, items: { type: Type.STRING } },
                    donts: { type: Type.ARRAY, items: { type: Type.STRING } },
                    whenToSeeDoctor: { type: Type.STRING },
                  },
                  required: ['title', 'summary', 'steps', 'dos', 'donts', 'whenToSeeDoctor'],
                },
              },
              required: [
                'intent',
                'transcript',
                'detectedLanguage',
                'languageLabel',
                'urgency',
                'spokenReply',
                'englishTranslation',
              ],
            },
          },
        });

      let response;
      try {
        response = await withRetry(() => runParse('gemini-4-hydrogen'), 2);
      } catch (err) {
        if (isTransientError(err)) {
          response = await withRetry(() => runParse('gemini-3.1-flash-lite'), 2);
        } else {
          throw err;
        }
      }

      const parsed = JSON.parse((response.text ?? '{}').trim());
      parsed.transcript = parsed.transcript || finalTranscript;
      return res.json(parsed);
    } catch (err) {
      const { status, message } = getFriendlyGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // Multilingual Spoken Reply TTS via gemini-3.8-flash-lite-tts (v1alpha) + Live API WAV fallback
  app.post('/api/voice/tts', async (req, res) => {
    try {
      const { text, style } = req.body as { text?: string; style?: string };
      const cleanText = text?.trim() || '';
      if (!cleanText) {
        return res.status(400).json({ error: 'Missing text for speech synthesis.' });
      }

      let base64Audio: string | undefined;

      // Attempt 1: gemini-3.8-flash-lite-tts on v1alpha
      try {
        const aiAlpha = createGeminiClient('v1alpha');
        const response = await withRetry(
          () =>
            aiAlpha.models.generateContent({
              model: 'gemini-3.8-flash-lite-tts',
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: cleanText,
                      ...(style ? { speechMetadata: { style } } : {}),
                    },
                  ],
                },
              ],
              config: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: 'Kore' },
                  },
                },
              },
            }),
          1
        );
        base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      } catch (ttsErr) {
        console.warn('v1alpha TTS fallback to gemini-3.8-live:', ttsErr instanceof Error ? ttsErr.message : ttsErr);
      }

      // Attempt 2: Synthesize crisp multilingual speech via gemini-3.8-live & wrap 24kHz PCM as WAV
      if (!base64Audio) {
        const ai = createGeminiClient('v1alpha');
        const pcmChunks: Buffer[] = [];
        await new Promise<void>((resolve, reject) => {
          let settled = false;
          const finish = (err?: unknown) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            if (err) reject(err);
            else resolve();
          };
          const timeout = setTimeout(() => finish(new Error('Live TTS synthesis timed out.')), 15000);

          ai.live
            .connect({
              model: 'gemini-3.8-live',
              config: {
                responseModalities: [Modality.AUDIO],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: 'Kore' },
                  },
                },
                systemInstruction:
                  'You are a multilingual text-to-speech voice for VoiceCare. Read the exact message given by the user aloud verbatim, in its native Indian language or English, with a warm, clear, caring tone. Do not add greetings or extra commentary.',
              },
              callbacks: {
                onmessage: (message: LiveServerMessage) => {
                  for (const part of message.serverContent?.modelTurn?.parts ?? []) {
                    if (part.inlineData?.data) {
                      pcmChunks.push(Buffer.from(part.inlineData.data, 'base64'));
                    }
                  }
                  if (message.serverContent?.turnComplete) {
                    finish();
                  }
                },
                onerror: (e: unknown) => {
                  finish(e instanceof Error ? e : new Error('Live TTS error'));
                },
                onclose: () => {
                  finish();
                },
              },
            })
            .then((session) => {
              session.sendClientContent({
                turns: [
                  {
                    role: 'user',
                    parts: [{ text: `Read this aloud verbatim:\n${cleanText}` }],
                  },
                ],
                turnComplete: true,
              });
              const checkDone = setInterval(() => {
                if (settled) {
                  clearInterval(checkDone);
                  try {
                    session.close();
                  } catch {
                    // ignore
                  }
                }
              }, 100);
            })
            .catch(finish);
        });

        if (pcmChunks.length > 0) {
          const wav = wrapPcm16AsWav(Buffer.concat(pcmChunks), 24000, 1);
          base64Audio = wav.toString('base64');
        }
      }

      if (!base64Audio) {
        return res.status(502).json({ error: 'TTS model returned no audio data.' });
      }

      return res.json({
        audioBase64: base64Audio,
        mimeType: 'audio/wav',
      });
    } catch (err) {
      const { status, message } = getFriendlyGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // Real-time Two-Way Live Voice Call WebSocket Bridge (/ws/live)
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/live' });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let isClosing = false;

    interface LiveClinicContext {
      placeId: string;
      name: string;
      address?: string;
      phone?: string;
      directionsUri?: string;
      distanceKm: number;
      doctorName: string;
      specialty: string;
      estimatedWaitMins: number;
      slots: Array<{ dateLabel: string; time: string }>;
    }

    let sessionContext: {
      preferredLanguage: string;
      locationName: string;
      lat?: number;
      lng?: number;
      discoveredClinics: LiveClinicContext[];
      familyMembers: Array<{ id?: string; name: string; relation: string; age: number; conditions?: string }>;
      activeAppointments: Array<{
        id: string;
        tokenNumber: string;
        clinicName: string;
        patientName: string;
        appointmentDate: string;
        appointmentTime: string;
        status: string;
      }>;
    } = {
      preferredLanguage: 'te',
      locationName: 'Tenali & Rural Guntur, Andhra Pradesh',
      discoveredClinics: [],
      familyMembers: [],
      activeAppointments: [],
    };

    const sendToClient = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const startLiveSession = async () => {
      try {
        const ai = createGeminiClient('v1alpha');

        const findClinicsDecl: FunctionDeclaration = {
          name: 'find_nearby_clinics',
          description:
            'Searches Google Maps for real nearby clinics, doctors, hospitals, or primary health centres based on symptoms or specialty.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              query: {
                type: Type.STRING,
                description: 'Search query such as "general clinic fever", "pediatrician", or "primary health centre".',
              },
            },
            required: ['query'],
          },
        };

        const bookAppointmentDecl: FunctionDeclaration = {
          name: 'book_clinic_appointment',
          description:
            'Confirms and books a doctor appointment slot at one of the discovered nearby clinics for the patient.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              clinicName: { type: Type.STRING, description: 'Name of the chosen clinic.' },
              clinicIndex: {
                type: Type.INTEGER,
                description: '0-based index of the clinic from the discovered clinics list (0 = closest).',
              },
              appointmentDate: { type: Type.STRING, description: 'Date label such as Today or Tomorrow.' },
              appointmentTime: { type: Type.STRING, description: 'Time slot such as 09:30 AM or 10:00 AM.' },
              patientName: { type: Type.STRING, description: 'Patient or family relation name.' },
              symptomSummaryEnglish: {
                type: Type.STRING,
                description: 'Brief English summary of the patient symptoms for the clinic doctor.',
              },
            },
            required: ['appointmentDate', 'appointmentTime'],
          },
        };

        const emergencyAlertDecl: FunctionDeclaration = {
          name: 'trigger_emergency_alert',
          description:
            'Triggers an urgent 108 ambulance helpline alert when the patient reports emergency red-flag symptoms like chest pain, severe breathing difficulty, heavy bleeding, stroke signs, or unconsciousness.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              reason: { type: Type.STRING, description: 'Emergency symptom reported.' },
            },
            required: ['reason'],
          },
        };

        const systemInstruction = `You are VoiceCare, a warm, caring, real-time voice healthcare assistant for rural and semi-urban India.
You are in a LIVE two-way phone-style voice conversation. Keep each spoken reply concise, natural, clear, and conversational (1-3 short sentences), just like talking on a call, so the patient can respond easily!

LANGUAGE RULE:
- Default/selected language code: "${sessionContext.preferredLanguage}" (te=Telugu, hi=Hindi, ta=Tamil, kn=Kannada, mr=Marathi, en=English).
- Always reply in the SAME Indian language the patient speaks (or "${sessionContext.preferredLanguage}" at the start).

CURRENT CONTEXT:
- Patient Location Hub: ${sessionContext.locationName}
- Nearby Clinics already loaded: ${JSON.stringify(sessionContext.discoveredClinics.slice(0, 5))}
- Family Profiles: ${JSON.stringify(sessionContext.familyMembers)}
- Existing Confirmed Appointments: ${JSON.stringify(sessionContext.activeAppointments)}

WHAT TO DO IN THIS CALL:
1. Listen to the patient's symptoms, question, or family member name.
2. If they report emergency symptoms (chest pain, severe breathing trouble, uncontrolled bleeding, sudden slurred speech/weakness, poisoning, unconsciousness), immediately call "trigger_emergency_alert" and urge them to call 108 or visit the nearest hospital emergency desk right away.
3. If they ask for a doctor or nearby clinic, call "find_nearby_clinics" (or reference loaded nearby clinics by name and distance) and offer 1-2 available slots (e.g. Tomorrow 10:00 AM).
4. As soon as they confirm a clinic or slot, call "book_clinic_appointment" and speak the confirmed clinic, time, and token number back to them warmly.
5. Also answer basic home-care or medicine instruction questions gently and advise following a qualified doctor's advice.`;

        liveSession = await ai.live.connect({
          model: 'gemini-3.8-live',
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: 'Zephyr' },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [
              {
                functionDeclarations: [findClinicsDecl, bookAppointmentDecl, emergencyAlertDecl],
              },
            ],
            systemInstruction,
          },
          callbacks: {
            onmessage: async (message: LiveServerMessage) => {
              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                sendToClient({
                  type: 'input_transcript',
                  text: content.inputTranscription.text,
                });
              }
              if (content?.outputTranscription?.text) {
                sendToClient({
                  type: 'output_transcript',
                  text: content.outputTranscription.text,
                });
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  sendToClient({ type: 'audio', data: part.inlineData.data });
                }
              }
              if (content?.interrupted) {
                sendToClient({ type: 'interrupted' });
              }
              if (content?.turnComplete) {
                sendToClient({ type: 'turn_complete' });
              }

              for (const call of message.toolCall?.functionCalls ?? []) {
                if (!liveSession) continue;
                try {
                  if (call.name === 'find_nearby_clinics') {
                    const args = (call.args || {}) as { query?: string };
                    const clinics = await fetchNearbyClinicsFromPlaces({
                      lat: sessionContext.lat,
                      lng: sessionContext.lng,
                      query: args.query,
                      locationName: sessionContext.locationName,
                    });
                    sessionContext.discoveredClinics = clinics;
                    sendToClient({ type: 'clinics_updated', clinics, query: args.query || '' });
                    liveSession.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            clinics: clinics.slice(0, 4).map((c, idx) => ({
                              index: idx,
                              name: c.name,
                              distanceKm: c.distanceKm,
                              doctorName: c.doctorName,
                              estimatedWaitMins: c.estimatedWaitMins,
                              consultationFee: c.consultationFee,
                              nextSlots: c.slots.slice(0, 3).map((s) => `${s.dateLabel} ${s.time}`),
                            })),
                          },
                        },
                      ],
                    });
                  } else if (call.name === 'book_clinic_appointment') {
                    const args = (call.args || {}) as {
                      clinicName?: string;
                      clinicIndex?: number;
                      appointmentDate?: string;
                      appointmentTime?: string;
                      patientName?: string;
                      symptomSummaryEnglish?: string;
                    };
                    let available = sessionContext.discoveredClinics;
                    if (available.length === 0) {
                      available = await fetchNearbyClinicsFromPlaces({
                        lat: sessionContext.lat,
                        lng: sessionContext.lng,
                        locationName: sessionContext.locationName,
                      });
                      sessionContext.discoveredClinics = available;
                    }
                    let chosen = available[0];
                    if (typeof args.clinicIndex === 'number' && available[args.clinicIndex]) {
                      chosen = available[args.clinicIndex];
                    } else if (args.clinicName) {
                      const norm = args.clinicName.toLowerCase();
                      const match = available.find((c) => c.name.toLowerCase().includes(norm));
                      if (match) chosen = match;
                    }

                    const tokenNumber = `VC-${Math.floor(110 + Math.random() * 880)}`;
                    const dateLabel = args.appointmentDate || 'Tomorrow';
                    const timeLabel = args.appointmentTime || '10:00 AM';

                    sendToClient({
                      type: 'appointment_booked',
                      booking: {
                        tokenNumber,
                        clinicPlaceId: chosen?.placeId,
                        clinicName: chosen?.name || args.clinicName || 'Nearby Clinic',
                        appointmentDate: dateLabel,
                        appointmentTime: timeLabel,
                        patientName: args.patientName,
                        symptomSummaryEnglish: args.symptomSummaryEnglish || 'Voice consultation',
                      },
                    });

                    liveSession.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            confirmed: true,
                            tokenNumber,
                            clinicName: chosen?.name || args.clinicName || 'Nearby Clinic',
                            doctorName: chosen?.doctorName || 'Duty Doctor',
                            appointmentDate: dateLabel,
                            appointmentTime: timeLabel,
                          },
                        },
                      ],
                    });
                  } else if (call.name === 'trigger_emergency_alert') {
                    const args = (call.args || {}) as { reason?: string };
                    sendToClient({
                      type: 'emergency_alert',
                      reason: args.reason || 'Urgent symptoms reported',
                    });
                    liveSession.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: {
                            alertDisplayed: true,
                            instruction:
                              'Tell the patient immediately in their language to call 108 or 112 or go to the nearest emergency hospital.',
                          },
                        },
                      ],
                    });
                  }
                } catch (toolErr) {
                  liveSession.sendToolResponse({
                    functionResponses: [
                      {
                        id: call.id,
                        name: call.name,
                        response: {
                          error:
                            toolErr instanceof Error ? toolErr.message : 'Unable to complete action',
                        },
                      },
                    ],
                  });
                }
              }
            },
            onerror: (err: unknown) => {
              console.error('Live session onerror:', err);
              const { message } = getFriendlyGeminiError(err);
              sendToClient({ type: 'error', message });
            },
            onclose: (ev?: unknown) => {
              console.log('Live session onclose:', ev);
              if (!isClosing) {
                sendToClient({ type: 'closed' });
              }
            },
          },
        });

        sendToClient({ type: 'ready' });

        // Prompt an immediate short spoken greeting in the user's selected language so they hear VoiceCare right away
        const greetingLanguageMap: Record<string, string> = {
          te: 'Telugu',
          hi: 'Hindi',
          ta: 'Tamil',
          kn: 'Kannada',
          mr: 'Marathi',
          bn: 'Bengali',
          en: 'English',
        };
        const langName = greetingLanguageMap[sessionContext.preferredLanguage] || 'Telugu';
        liveSession.sendClientContent({
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text: `Greet the patient briefly in 1 warm sentence in ${langName} (say you are VoiceCare and ask how you can help them today with clinics, doctor appointments, or health guidance).`,
                },
              ],
            },
          ],
          turnComplete: true,
        });
      } catch (err) {
        const { message } = getFriendlyGeminiError(err);
        sendToClient({ type: 'error', message });
      }
    };

    clientWs.on('message', (rawData) => {
      try {
        const parsed = JSON.parse(rawData.toString()) as {
          type?: string;
          audio?: string;
          text?: string;
          preferredLanguage?: string;
          locationName?: string;
          lat?: number;
          lng?: number;
          discoveredClinics?: LiveClinicContext[];
          familyMembers?: Array<{ id?: string; name: string; relation: string; age: number; conditions?: string }>;
          activeAppointments?: Array<{
            id: string;
            tokenNumber: string;
            clinicName: string;
            patientName: string;
            appointmentDate: string;
            appointmentTime: string;
            status: string;
          }>;
        };

        if (parsed.type === 'init') {
          sessionContext = {
            preferredLanguage: parsed.preferredLanguage || 'te',
            locationName: parsed.locationName || 'Tenali & Rural Guntur, Andhra Pradesh',
            lat: parsed.lat,
            lng: parsed.lng,
            discoveredClinics: parsed.discoveredClinics || [],
            familyMembers: parsed.familyMembers || [],
            activeAppointments: parsed.activeAppointments || [],
          };
          if (!liveSession) {
            void startLiveSession();
          }
          return;
        }

        if (parsed.type === 'audio' && parsed.audio && liveSession) {
          liveSession.sendRealtimeInput({
            audio: { data: parsed.audio, mimeType: 'audio/pcm;rate=16000' },
          });
          return;
        }

        if (parsed.type === 'text' && parsed.text && liveSession) {
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: parsed.text }] }],
            turnComplete: true,
          });
        }
      } catch {
        // ignore malformed websocket packet
      }
    });

    clientWs.on('close', () => {
      isClosing = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore
        }
        liveSession = null;
      }
    });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`VoiceCare server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start VoiceCare server:', err);
  process.exit(1);
});
