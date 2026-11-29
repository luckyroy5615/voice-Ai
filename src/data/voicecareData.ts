import {
  AppointmentBooking,
  FamilyMember,
  LocationHub,
  SupportedLanguage,
} from '../types/voicecare';

export const LANGUAGE_OPTIONS: Array<{
  code: SupportedLanguage;
  label: string;
  nativeLabel: string;
}> = [
  { code: 'te', label: 'Telugu', nativeLabel: 'తెలుగు' },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिंदी' },
  { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்' },
  { code: 'kn', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ' },
  { code: 'mr', label: 'Marathi', nativeLabel: 'मराठी' },
  { code: 'en', label: 'English', nativeLabel: 'English' },
];

export const RURAL_LOCATION_HUBS: LocationHub[] = [
  { id: 'tenali', name: 'Tenali & Rural Guntur', state: 'Andhra Pradesh', lat: 16.2428, lng: 80.6400 },
  { id: 'tirupati', name: 'Chandragiri & Tirupati', state: 'Andhra Pradesh', lat: 13.6288, lng: 79.4192 },
  { id: 'amalapuram', name: 'Amalapuram (Konaseema)', state: 'Andhra Pradesh', lat: 16.5787, lng: 82.0061 },
  { id: 'warangal', name: 'Warangal Rural', state: 'Telangana', lat: 17.9689, lng: 79.5941 },
  { id: 'madurai', name: 'Melur & Madurai Rural', state: 'Tamil Nadu', lat: 10.0322, lng: 78.3389 },
  { id: 'varanasi', name: 'Pindra & Varanasi Rural', state: 'Uttar Pradesh', lat: 25.4484, lng: 82.8806 },
];

export const SEED_FAMILY_MEMBERS: FamilyMember[] = [
  {
    id: 'fam-self',
    name: 'Raju',
    relation: 'Self',
    age: 34,
    conditions: 'None',
    preferredLanguage: 'te',
  },
  {
    id: 'fam-amma',
    name: 'Lakshmi Devi (Amma)',
    relation: 'Mother',
    age: 64,
    conditions: 'High BP, Knee Pain',
    preferredLanguage: 'te',
  },
  {
    id: 'fam-nanna',
    name: 'Subba Rao (Nanna)',
    relation: 'Father',
    age: 68,
    conditions: 'Type 2 Diabetes',
    preferredLanguage: 'te',
  },
];

export const VOICE_SAMPLE_PROMPTS: Array<{
  id: string;
  lang: SupportedLanguage;
  tag: string;
  text: string;
}> = [
  {
    id: 'te-fever',
    lang: 'te',
    tag: 'Telugu · Fever & Clinic',
    text: 'నాకు జ్వరం మరియు తలనొప్పిగా ఉంది. దగ్గరలో డాక్టర్ అపాయింట్మెంట్ కావాలి.',
  },
  {
    id: 'te-book',
    lang: 'te',
    tag: 'Telugu · Confirm 10 AM',
    text: 'మొదటి క్లినిక్ లో రేపు ఉదయం 10 గంటలకు అపాయింట్మెంట్ బుక్ చేయండి.',
  },
  {
    id: 'hi-cough',
    lang: 'hi',
    tag: 'Hindi · Clinic Search',
    text: 'मुझे दो दिन से बुखार और खांसी है, पास के क्लिनिक में कल सुबह डॉक्टर दिखाना है।',
  },
  {
    id: 'ta-bp',
    lang: 'ta',
    tag: 'Tamil · Mother Checkup',
    text: 'என் அம்மாவுக்கு ரத்த அழுத்தம் பரிசோதனைக்கு அருகிலுள்ள கிளினிக்கில் நேரம் வேண்டும்.',
  },
  {
    id: 'en-ors',
    lang: 'te',
    tag: 'Telugu · Care Guide',
    text: 'జ్వరం తగ్గే వరకు ఇంట్లో ఏ జాగ్రత్తలు తీసుకోవాలి మరియు ORS ఎలా తాగాలి?',
  },
];

export const SEED_APPOINTMENTS: AppointmentBooking[] = [
  {
    id: 'appt-seed-1',
    tokenNumber: 'VC-108',
    clinicPlaceId: 'sample-phc-tenali',
    clinicName: 'Tenali Area Community Health Clinic',
    clinicAddress: 'Main Road, Morrispet, Tenali, Andhra Pradesh',
    doctorName: 'Dr. K. Padmavathi (General Physician)',
    specialty: 'General Medicine & Fever Care',
    patientId: 'fam-amma',
    patientName: 'Lakshmi Devi (Amma)',
    patientRelation: 'Mother',
    appointmentDate: 'Tomorrow',
    appointmentTime: '10:00 AM',
    symptomsLocal: 'బీపీ చెకప్ మరియు మోకాలి నొప్పి',
    symptomsEnglish: 'Routine BP checkup and knee joint pain follow-up',
    language: 'te',
    status: 'Confirmed',
    createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
  },
];
