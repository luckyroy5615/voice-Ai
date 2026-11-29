import React, { useCallback, useState } from 'react';
import {
  APIProvider,
  Map as GoogleMap,
  AdvancedMarker,
  Pin,
  InfoWindow,
} from '@vis.gl/react-google-maps';
import {
  MapPin,
  Navigation,
  Clock,
  Star,
  Phone,
  Search,
  LocateFixed,
  Loader2,
  CalendarCheck,
  AlertCircle,
} from 'lucide-react';
import { ClinicSlot, DiscoveredClinic, LocationHub } from '../types/voicecare';
import { RURAL_LOCATION_HUBS } from '../data/voicecareData';

interface ClinicMapExplorerProps {
  mapsApiKey: string;
  selectedHub: LocationHub;
  onSelectHub: (hub: LocationHub) => void;
  userCoords: { lat: number; lng: number } | null;
  onUseMyLocation: () => void;
  clinics: DiscoveredClinic[];
  selectedClinicId: string | null;
  onSelectClinic: (placeId: string | null) => void;
  isLoadingClinics: boolean;
  clinicsError: string | null;
  onSearchClinics: (query: string) => void;
  onBookSlot: (clinic: DiscoveredClinic, slot: ClinicSlot) => void;
}

export const ClinicMapExplorer: React.FC<ClinicMapExplorerProps> = ({
  mapsApiKey,
  selectedHub,
  onSelectHub,
  userCoords,
  onUseMyLocation,
  clinics,
  selectedClinicId,
  onSelectClinic,
  isLoadingClinics,
  clinicsError,
  onSearchClinics,
  onBookSlot,
}) => {
  const [searchText, setSearchText] = useState('');
  const [infoClinic, setInfoClinic] = useState<DiscoveredClinic | null>(null);

  const center = userCoords || { lat: selectedHub.lat, lng: selectedHub.lng };
  const activeClinic =
    clinics.find((c) => c.placeId === selectedClinicId) || clinics[0] || null;

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    onSearchClinics(searchText);
  };

  const handleMarkerClick = useCallback(
    (clinic: DiscoveredClinic) => {
      onSelectClinic(clinic.placeId);
      setInfoClinic(clinic);
    },
    [onSelectClinic]
  );

  return (
    <section aria-label="Nearby Clinic Discovery" className="space-y-4">
      {/* Location & Search Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-teal-700 shrink-0" />
            <select
              aria-label="Select village or town area"
              value={userCoords ? 'gps' : selectedHub.id}
              onChange={(e) => {
                const hub = RURAL_LOCATION_HUBS.find((h) => h.id === e.target.value);
                if (hub) onSelectHub(hub);
              }}
              className="min-h-[44px] px-3 py-2 text-sm font-medium bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-teal-700 cursor-pointer"
            >
              {userCoords && <option value="gps">Current GPS Location</option>}
              {RURAL_LOCATION_HUBS.map((hub) => (
                <option key={hub.id} value={hub.id}>
                  {hub.name}, {hub.state}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={onUseMyLocation}
            className="inline-flex items-center gap-2 min-h-[44px] px-3.5 py-2 text-xs font-medium text-teal-900 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LocateFixed className="w-4 h-4" />
            <span>Use My GPS</span>
          </button>
        </div>

        <form onSubmit={handleSearch} className="flex items-center gap-2 flex-1 max-w-md">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search clinic, PHC, fever doctor, pediatrician..."
              className="w-full min-h-[44px] pl-10 pr-3 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700 focus:bg-white"
            />
          </div>
          <button
            type="submit"
            disabled={isLoadingClinics}
            className="min-h-[44px] px-4 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Find
          </button>
        </form>
      </div>

      {/* Main Split: Interactive Google Map + Real Nearby Participating Clinics List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Google Map View (explicit height per CF2) */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800">
              Nearby Clinics Map · {userCoords ? 'Your GPS Area' : selectedHub.name}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              {clinics.length} clinics found
            </span>
          </div>

          <div className="relative w-full h-[360px] lg:h-[480px] bg-slate-100">
            {mapsApiKey ? (
              <APIProvider apiKey={mapsApiKey} language="en" region="IN">
                <GoogleMap
                  center={center}
                  defaultZoom={13}
                  mapId="DEMO_MAP_ID"
                  gestureHandling="greedy"
                  internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                  style={{ width: '100%', height: '100%' }}
                >
                  {clinics.map((clinic, idx) => {
                    const isSelected = activeClinic?.placeId === clinic.placeId;
                    return (
                      <AdvancedMarker
                        key={clinic.placeId}
                        position={{ lat: clinic.lat, lng: clinic.lng }}
                        onClick={() => handleMarkerClick(clinic)}
                      >
                        <Pin
                          background={isSelected ? '#0F766E' : '#DC2626'}
                          borderColor="#FFFFFF"
                          glyphColor="#FFFFFF"
                          glyphText={String(idx + 1)}
                        />
                      </AdvancedMarker>
                    );
                  })}

                  {infoClinic && (
                    <InfoWindow
                      position={{ lat: infoClinic.lat, lng: infoClinic.lng }}
                      onCloseClick={() => setInfoClinic(null)}
                    >
                      <div className="p-1 max-w-[220px] space-y-1 text-slate-900">
                        <div className="font-semibold text-sm">{infoClinic.name}</div>
                        <div className="text-xs text-slate-600">{infoClinic.address}</div>
                        <div className="text-xs font-medium text-teal-800">
                          {infoClinic.doctorName} · ~{infoClinic.estimatedWaitMins} min wait
                        </div>
                        {infoClinic.directionsUri && (
                          <a
                            href={infoClinic.directionsUri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-block text-xs font-semibold text-teal-700 underline pt-1"
                          >
                            Open Directions
                          </a>
                        )}
                      </div>
                    </InfoWindow>
                  )}
                </GoogleMap>
              </APIProvider>
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-2 text-slate-600">
                <MapPin className="w-6 h-6 text-slate-400" />
                <p className="text-sm font-medium text-slate-800">Interactive map preview loading</p>
                <p className="text-xs text-slate-500 max-w-xs">
                  Clinics returned by Google Places are listed on the right with one-tap Google Maps directions and slot booking.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Right: Discovered Clinics & Instant Appointment Slots */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800">
              Participating Clinics &amp; Live Doctor Slots
            </span>
            {isLoadingClinics && (
              <span className="inline-flex items-center gap-1.5 text-xs text-teal-800">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Searching...</span>
              </span>
            )}
          </div>

          <div className="divide-y divide-slate-100 max-h-[480px] overflow-y-auto flex-1">
            {clinicsError ? (
              <div className="p-6 flex items-start gap-3 text-sm text-red-800 bg-red-50/50">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-medium">Could not load nearby clinics</div>
                  <div className="text-xs text-red-700 mt-1">{clinicsError}</div>
                </div>
              </div>
            ) : isLoadingClinics && clinics.length === 0 ? (
              <div className="p-6 space-y-4">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="animate-pulse space-y-2">
                    <div className="h-4 bg-slate-200 rounded w-2/3" />
                    <div className="h-3 bg-slate-100 rounded w-full" />
                    <div className="h-8 bg-slate-100 rounded w-1/2" />
                  </div>
                ))}
              </div>
            ) : clinics.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-sm font-medium text-slate-800">No clinics matched this search.</p>
                <p className="text-xs text-slate-500">
                  Try another town hub or search for “Primary Health Centre” or “Clinic”.
                </p>
              </div>
            ) : (
              clinics.map((clinic, idx) => {
                const isSelected = activeClinic?.placeId === clinic.placeId;
                return (
                  <div
                    key={clinic.placeId}
                    onClick={() => onSelectClinic(clinic.placeId)}
                    className={`p-4 space-y-3 transition-colors cursor-pointer ${
                      isSelected ? 'bg-teal-50/50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono font-semibold text-teal-800 tabular-nums">
                            {idx + 1}.
                          </span>
                          <h3 className="text-sm font-semibold text-slate-900 truncate">{clinic.name}</h3>
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">{clinic.address}</p>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1.5">
                          <span className="font-mono tabular-nums font-medium text-slate-700">
                            {clinic.distanceKm} km away
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{clinic.doctorName}</span>
                          {clinic.rating && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-0.5 tabular-nums text-slate-700">
                                <Star className="w-3 h-3 fill-amber-500 text-amber-500" />
                                {clinic.rating}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-xs font-semibold text-slate-900 tabular-nums">
                          {clinic.consultationFee}
                        </div>
                        <div className="text-[11px] text-emerald-700 flex items-center justify-end gap-1 mt-0.5 tabular-nums">
                          <Clock className="w-3 h-3" />
                          <span>~{clinic.estimatedWaitMins}m wait</span>
                        </div>
                      </div>
                    </div>

                    {/* Slot Buttons + Directions/Call */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {clinic.slots.map((slot) => (
                          <button
                            key={slot.id}
                            type="button"
                            disabled={!slot.available}
                            onClick={(e) => {
                              e.stopPropagation();
                              onBookSlot(clinic, slot);
                            }}
                            className={`inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              slot.available
                                ? 'bg-white border-teal-200 text-teal-900 hover:bg-teal-700 hover:text-white hover:border-teal-700'
                                : 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                            }`}
                          >
                            <CalendarCheck className="w-3 h-3" />
                            <span>
                              {slot.dateLabel} {slot.time}
                            </span>
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {clinic.phone && (
                          <a
                            href={`tel:${clinic.phone}`}
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            <span>Call</span>
                          </a>
                        )}
                        {clinic.directionsUri && (
                          <a
                            href={clinic.directionsUri}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:underline"
                          >
                            <Navigation className="w-3.5 h-3.5" />
                            <span>Directions</span>
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
