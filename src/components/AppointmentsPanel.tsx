import React, { useState } from 'react';
import {
  CalendarCheck,
  Copy,
  Check,
  Printer,
  Navigation,
  XCircle,
  CheckCircle2,
  Mic,
} from 'lucide-react';
import { AppointmentBooking } from '../types/voicecare';

interface AppointmentsPanelProps {
  appointments: AppointmentBooking[];
  onCancelAppointment: (id: string) => void;
  onCompleteAppointment: (id: string) => void;
  onQuickVoiceBook: () => void;
}

export const AppointmentsPanel: React.FC<AppointmentsPanelProps> = ({
  appointments,
  onCancelAppointment,
  onCompleteAppointment,
  onQuickVoiceBook,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'Confirmed' | 'Completed' | 'Cancelled'>('all');

  const filtered = appointments
    .filter((a) => (statusFilter === 'all' ? true : a.status === statusFilter))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const handleCopySlip = async (appt: AppointmentBooking) => {
    const text = [
      `*VoiceCare Appointment Pass*`,
      `Token: ${appt.tokenNumber}`,
      `Patient: ${appt.patientName} (${appt.patientRelation})`,
      `Clinic: ${appt.clinicName}`,
      `Doctor: ${appt.doctorName}`,
      `Date & Time: ${appt.appointmentDate} · ${appt.appointmentTime}`,
      `Reason: ${appt.symptomsEnglish}`,
      appt.directionsUri ? `Map: ${appt.directionsUri}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    await navigator.clipboard.writeText(text);
    setCopiedId(appt.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <section aria-label="Booked Appointments" className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 no-print">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Appointments &amp; Bilingual Visit Passes
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Show your Token Pass at the clinic reception — includes both your spoken language and English summary
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
          {(['all', 'Confirmed', 'Completed', 'Cancelled'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`min-h-[34px] px-3 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st === 'all' ? 'All Visits' : st}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="p-10 text-center space-y-3">
          <CalendarCheck className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-medium text-slate-800">No appointments in this view yet.</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Speak to book a clinic visit or click any time slot on the Nearby Clinics map.
          </p>
          <button
            type="button"
            onClick={onQuickVoiceBook}
            className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors cursor-pointer"
          >
            <Mic className="w-4 h-4" />
            <span>Book with Sample Telugu Voice</span>
          </button>
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {filtered.map((appt) => (
            <div key={appt.id} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
              <div className="space-y-2 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-teal-800 tabular-nums">
                    Token {appt.tokenNumber}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span
                    className={`font-semibold ${
                      appt.status === 'Confirmed'
                        ? 'text-emerald-700'
                        : appt.status === 'Cancelled'
                          ? 'text-red-600'
                          : 'text-slate-600'
                    }`}
                  >
                    {appt.status}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span className="font-medium text-slate-900">
                    {appt.appointmentDate}, {appt.appointmentTime}
                  </span>
                </div>

                <div>
                  <h3 className="text-base font-semibold text-slate-900">{appt.clinicName}</h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {appt.doctorName} · {appt.clinicAddress}
                  </p>
                </div>

                <div className="text-xs text-slate-700 space-y-0.5 pt-1">
                  <div>
                    <span className="text-slate-500">Patient:</span>{' '}
                    <span className="font-semibold text-slate-900">
                      {appt.patientName} ({appt.patientRelation})
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Reported Symptoms:</span>{' '}
                    <span className="text-slate-800">{appt.symptomsLocal}</span>
                    {appt.symptomsEnglish && appt.symptomsEnglish !== appt.symptomsLocal && (
                      <span className="text-slate-500"> ({appt.symptomsEnglish})</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
                <button
                  type="button"
                  onClick={() => void handleCopySlip(appt)}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedId === appt.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === appt.id ? 'Copied Slip' : 'Share WhatsApp'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Pass</span>
                </button>

                {appt.directionsUri && (
                  <a
                    href={appt.directionsUri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 text-xs font-medium text-teal-900 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-xl transition-colors whitespace-nowrap shrink-0"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    <span>Directions</span>
                  </a>
                )}

                {appt.status === 'Confirmed' && (
                  <>
                    <button
                      type="button"
                      onClick={() => onCompleteAppointment(appt.id)}
                      className="inline-flex items-center gap-1 min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Visited</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onCancelAppointment(appt.id)}
                      className="inline-flex items-center gap-1 min-h-[40px] px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Cancel</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
