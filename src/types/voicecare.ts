export type SupportedLanguage = 'te' | 'hi' | 'ta' | 'kn' | 'mr' | 'bn' | 'en';

export type WorkspaceTab = 'voice-care' | 'clinics-map' | 'appointments' | 'care-guide';

export type UrgencyLevel = 'routine' | 'priority' | 'emergency_red_flag';

export interface FamilyMember {
  id: string;
  name: string;
  relation: string;
  age: number;
  conditions?: string;
  preferredLanguage: SupportedLanguage;
}

export interface LocationHub {
  id: string;
  name: string;
  state: string;
  lat: number;
  lng: number;
}

export interface ClinicSlot {
  id: string;
  dateLabel: string; // e.g., "Today", "Tomorrow"
  time: string; // e.g., "10:00 AM"
  doctorName: string;
  available: boolean;
}

export interface DiscoveredClinic {
  placeId: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  distanceKm: number;
  rating?: number;
  userRatingCount?: number;
  isOpenNow?: boolean;
  phone?: string;
  googleMapsUri?: string;
  directionsUri?: string;
  primaryType?: string;
  // Participating clinic schedule & queue overlay
  specialty: string;
  doctorName: string;
  estimatedWaitMins: number;
  consultationFee: string;
  slots: ClinicSlot[];
}

export interface AppointmentBooking {
  id: string;
  tokenNumber: string;
  clinicPlaceId: string;
  clinicName: string;
  clinicAddress: string;
  clinicPhone?: string;
  directionsUri?: string;
  doctorName: string;
  specialty: string;
  patientId: string;
  patientName: string;
  patientRelation: string;
  appointmentDate: string;
  appointmentTime: string;
  symptomsLocal: string;
  symptomsEnglish: string;
  language: SupportedLanguage;
  status: 'Confirmed' | 'Completed' | 'Cancelled';
  createdAt: string;
}

export interface CareGuidance {
  title: string;
  language: SupportedLanguage;
  summary: string;
  steps: string[];
  dos: string[];
  donts: string[];
  whenToSeeDoctor: string;
}

export interface VoiceCareAction {
  intent:
    | 'find_clinics'
    | 'book_appointment'
    | 'care_instruction'
    | 'check_appointments'
    | 'cancel_appointment'
    | 'emergency_alert'
    | 'general_reply';
  transcript: string;
  detectedLanguage: SupportedLanguage;
  languageLabel: string;
  urgency: UrgencyLevel;
  symptomSummaryEnglish?: string;
  specialtyNeeded?: string;
  searchQuery?: string;
  targetClinicName?: string;
  targetClinicIndex?: number;
  patientName?: string;
  appointmentDate?: string;
  appointmentTime?: string;
  spokenReply: string;
  englishTranslation: string;
  careGuidance?: CareGuidance;
}

export interface ConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  englishText?: string;
  languageLabel?: string;
  urgency?: UrgencyLevel;
  timestamp: string;
}
