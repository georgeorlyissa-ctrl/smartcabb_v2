import React, { useState, useEffect, useRef } from 'react';
import { motion } from '../../lib/motion';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Badge } from '../ui/badge';
import { useAppState } from '../../hooks/useAppState';
import { VehicleCategory, calculateDriverEarnings, getCommissionRateForRide, isReservationRide } from '../../lib/pricing';
import { getMinimumCreditForCategory } from '../../lib/pricing-config';
import { getVehicleDisplayName } from '../../lib/vehicle-helpers';
import { toast } from '../../lib/toast';
import { projectId, publicAnonKey } from '../../utils/supabase/info';
import { RideNotification } from './RideNotification';
import { FCMDiagnostic } from './FCMDiagnostic';
import { PreciseGPSTracker, reverseGeocode } from '../../lib/precise-gps';
import { registerDriverFCMToken } from '../../lib/driver-fcm';
import {
  stopAllNotifications,
  preloadVoices,
  unlockMobileAudio,
  playRideNotification,
} from '../../lib/notification-sound';
import { isNativeApp, nativeTTSCheck } from '../../lib/native-tts';
import { supabase, getFreshSession } from '../../lib/supabase';
import { consumePendingPushRide } from '../../lib/native-push';
import {
  isIOSNativePlatform,
  startDriverBackgroundLocation,
  stopDriverBackgroundLocation,
  updateDriverBackgroundLocationToken,
} from '../../lib/background-location';
import { NotificationBell } from '../AppNotificationsScreen';
import { addLocalNotification } from '../AppNotificationsScreen';

function isDriverFCMTokenRegistered(driverId: string): boolean {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return false;
  const registered = localStorage.getItem(`fcm_registered_${driverId}`);
  const token = localStorage.getItem(`fcm_token_${driverId}`);
  return registered === 'true' && !!token;
}

const Home = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" /></svg>
);
const DollarSign = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
);
const User = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>
);
const Power = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
);
const Star = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="currentColor" viewBox="0 0 24 24"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" /></svg>
);
const Navigation = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7" /></svg>
);
const Wallet = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" /></svg>
);
const AlertCircle = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
);
const XCircle = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
);
const SettingsIcon = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
);
const HelpIcon = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
);
const Clock = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
);
const TrendingUp = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" /></svg>
);
const ChevronRight = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
);

interface Driver {
  id: string;
  full_name: string;
  name?: string;
  phone: string;
  email?: string;
  balance: number;
  earningsBalance?: number;
  bonusBalance?: number;
  status: 'online' | 'offline' | 'busy';
  isApproved: boolean;
  rating: number;
  totalRides: number;
  photo?: string | null;
  photo_url?: string | null;
  profile_photo?: string | null;
  vehicle?: {
    make?: string;
    model?: string;
    year?: string;
    color?: string;
    plate?: string;
    category?: VehicleCategory;
    seats?: number;
  };
  currentLocation?: { latitude: number; longitude: number };
  accountType?: 'prepaid' | 'postpaid';
  ratedRidesCount?: number;
  rating_count?: number;
}

interface RideRequest {
  id: string;
  passengerId: string;
  passengerName: string;
  passengerPhone: string;
  pickup: { latitude: number; longitude: number; address: string };
  dropoff: { latitude: number; longitude: number; address: string };
  distance: number;
  estimatedPrice: number;
  vehicleCategory: VehicleCategory;
  timestamp: number;
}

type TabType = 'home' | 'rides' | 'earnings' | 'profile';

// Helper pour construire RideRequest depuis les données FCM/backend
function buildRideRequest(d: any): RideRequest {
  return {
    id: d.rideId || d.id,
    passengerId: d.passengerId || '',
    passengerName: d.passengerName || 'Passager',
    passengerPhone: d.passengerPhone || '',
    pickup: {
      latitude: parseFloat(d.pickupLat || d.pickup?.coordinates?.lat) || -4.3276,
      longitude: parseFloat(d.pickupLng || d.pickup?.coordinates?.lng) || 15.3136,
      address: d.pickupName || d.pickup?.name || 'Point de départ'
    },
    dropoff: {
      latitude: parseFloat(d.destinationLat || d.destination?.coordinates?.lat) || -4.3276,
      longitude: parseFloat(d.destinationLng || d.destination?.coordinates?.lng) || 15.3136,
      address: d.destinationName || d.destination?.name || 'Destination'
    },
    distance: parseFloat(d.distance) || 0,
    estimatedPrice: parseFloat(d.estimatedPrice) || 0,
    vehicleCategory: d.vehicleCategory,
    timestamp: Date.now()
  };
}

// ✅ Photos chauffeurs pour le carrousel du bandeau gains (mêmes assets que DriversLandingPage)
const EARNINGS_IMAGES = ['/drivers/driver1.png', '/drivers/driver2.png'];

export function DriverDashboardNew() {
  const { state, setCurrentDriver, setCurrentScreen, setCurrentRide, clearCurrentRide } = useAppState();
  const [activeTab, setActiveTab] = useState<TabType>('home');
  const [isOnline, setIsOnline] = useState(false);

  // Ref pour suivre la course active sans redémarrer le tracker GPS (pas de dépendance sur state.currentRide)
  const activeRideRef = useRef<any>(null);
  activeRideRef.current = state.currentRide;
  const [driver, setDriver] = useState<Driver | null>(null);
  const [pendingRideRequest, setPendingRideRequest] = useState<RideRequest | null>(null);
  // Course affichée au moment où un push « prise/annulée » arrive : sans ça,
  // le `ride_taken` d'une ANCIENNE course pouvait fermer la sonnerie et la
  // carte de la course SUIVANTE (d'où « des fois ça ne sonne pas »).
  const pendingRideRequestRef = useRef<RideRequest | null>(null);
  useEffect(() => {
    pendingRideRequestRef.current = pendingRideRequest;
  }, [pendingRideRequest]);
  // Filet de sécurité : évite de rouvrir la même course active en boucle
  // lorsque le push `reservation_started` n'est jamais arrivé.
  const activeRideFallbackRef = useRef<string | null>(null);
  const [showWalletManager, setShowWalletManager] = useState(false);
  const [showFCMDiagnostic, setShowFCMDiagnostic] = useState(false);
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  // ✅ refreshKey : incrémenté quand on revient sur driver-dashboard → recharge les données
  const [refreshKey, setRefreshKey] = useState(0);
  // ✅ États pour l'historique et les stats
  const [rideHistory, setRideHistory]       = useState<any[]>([]);
  const [rideStats, setRideStats]           = useState<any>({ today: { count: 0, earnings: 0 }, week: { count: 0, earnings: 0 }, month: { count: 0, earnings: 0 }, total: { count: 0, earnings: 0 } });
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [isAccepting, setIsAccepting] = useState(false);
  const [closingActiveRide, setClosingActiveRide] = useState(false);

  // 👁️ Masquer/Afficher les soldes
  const [showBalance, setShowBalance] = useState(true);

  // 📅 Réservations proposées en attente d'acceptation (via backend : pas de session Auth côté conducteur)
  const [pendingReservations, setPendingReservations] = useState(0);
  useEffect(() => {
    const did = state.currentDriver?.id || driver?.id;
    if (!did) return;
    let alive = true;
    const load = async () => {
      try {
        const resp = await fetch(
          `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/reservations/driver/${did}`,
          { headers: { 'Authorization': `Bearer ${publicAnonKey}` } }
        );
        const j = await resp.json();
        if (alive && j.success) {
          setPendingReservations((j.rides || []).filter((r: any) => r.driver_status === 'proposed').length);
        }
      } catch {}
    };
    load();
    const iv = setInterval(load, 60000);
    return () => { alive = false; clearInterval(iv); };
  }, [state.currentDriver?.id, (driver as any)?.id, refreshKey]);

  // ✅ Carrousel photos chauffeurs (bandeau gains)
  const [earningsImgIndex, setEarningsImgIndex] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => {
      setEarningsImgIndex(prev => (prev + 1) % EARNINGS_IMAGES.length);
    }, 3500);
    return () => clearInterval(interval);
  }, []);

  // 🌙 Dark mode
  const [isDark, setIsDark] = useState<boolean>(() => {
    try { return localStorage.getItem('smartcabb_dark_mode') === 'true'; } catch { return false; }
  });
  const toggleDark = () => {
    setIsDark(prev => {
      const next = !prev;
      try {
        localStorage.setItem('smartcabb_dark_mode', String(next));
        if (next) document.documentElement.classList.add('dark');
        else document.documentElement.classList.remove('dark');
      } catch {}
      return next;
    });
  };

  // 🔇 Avertir UNE SEULE FOIS si le téléphone n'a pas de voix disponible
  // (sonnerie OK mais moteur TTS absent / sans voix française).
  const [showVoiceHint, setShowVoiceHint] = useState(false);
  useEffect(() => {
    const onVoiceUnavailable = () => {
      try {
        if (localStorage.getItem('smartcabb_voice_hint_dismissed') === '1') return;
      } catch { /* ignore */ }
      setShowVoiceHint(true);
    };
    window.addEventListener('smartcabb:voice-unavailable', onVoiceUnavailable as EventListener);
    return () => window.removeEventListener('smartcabb:voice-unavailable', onVoiceUnavailable as EventListener);
  }, []);
  const dismissVoiceHint = () => {
    setShowVoiceHint(false);
    try { localStorage.setItem('smartcabb_voice_hint_dismissed', '1'); } catch { /* ignore */ }
  };

  // 🔎 Sur l'APK : vérifier le moteur de voix dès l'ouverture (délai 3 s côté
  // module). Sur certains Android, l'appel ne répond jamais : sans ce test
  // l'écran restait bloqué sur « vérification… » et la voix était silencieuse
  // sans explication.
  useEffect(() => {
    if (!driver?.id || !isNativeApp()) return;
    let alive = true;
    (async () => {
      const check = await nativeTTSCheck();
      if (!alive) return;
      if (!check.available) {
        try {
          if (localStorage.getItem('smartcabb_voice_hint_dismissed') === '1') return;
        } catch { /* ignore */ }
        setShowVoiceHint(true);
        console.warn('⚠️ [TTS] Voix indisponible au démarrage:', check.reason, check.languages);
      }
    })();
    return () => { alive = false; };
  }, [driver?.id]);

  // ✅ Refresh des données quand on revient sur le dashboard (après clôture de course)
  useEffect(() => {
    if (state.currentScreen === 'driver-dashboard' && driver) {
      console.log('🔄 Retour dashboard — rechargement des données conducteur...');
      setRefreshKey(k => k + 1);
    }
  }, [state.currentScreen]);

  // ============================================================
  // ✅ Charger l'historique des courses du conducteur
  // ============================================================
  useEffect(() => {
    const loadRideHistory = async () => {
      const driverId = state.currentDriver?.id || driver?.id;
      if (!driverId) return;
      setLoadingHistory(true);
      try {
        const res = await fetch(
          `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/driver/${driverId}/rides`,
          { headers: { 'Authorization': `Bearer ${publicAnonKey}` } }
        );
        if (res.ok) {
          const data = await res.json();
          if (data.success) {
            setRideHistory(data.rides || []);
            if (data.stats) setRideStats(data.stats);
          }
        }
      } catch (e) {
        console.error('❌ Erreur chargement historique driver:', e);
      } finally {
        setLoadingHistory(false);
      }
    };
    loadRideHistory();
  }, [state.currentDriver?.id, driver?.id, refreshKey]);

  // ✅ Auto-refresh du profil toutes les 30s (pour voir les nouvelles notes rapidement)
  useEffect(() => {
    if (activeTab !== 'profile') return;
    const interval = setInterval(() => {
      setRefreshKey(k => k + 1);
    }, 30000);
    return () => clearInterval(interval);
  }, [activeTab]);

  const [currentLocation, setCurrentLocation] = useState<{ lat: number; lng: number } | null>({
    lat: -4.3276,
    lng: 15.3136
  });
  const [currentAddress, setCurrentAddress] = useState<string>('Kinshasa, RDC');
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsTracker] = useState(() => new PreciseGPSTracker());

  // ============================================================
  // 1. Charger le profil conducteur
  // ============================================================
  useEffect(() => {
    const loadDriver = async () => {
      if (!state.currentDriver?.id) return;

      let attempts = 0;
      const maxAttempts = 3;
      const delays = [0, 2000, 5000];

      while (attempts < maxAttempts) {
        try {
          if (attempts > 0) {
            await new Promise(resolve => setTimeout(resolve, delays[attempts]));
          }

          const response = await fetch(
            `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/drivers/${state.currentDriver.id}`,
            { headers: { 'Authorization': `Bearer ${publicAnonKey}` } }
          );

          if (response.ok) {
            const data = await response.json();
            if (data.success && data.driver) {
              setDriver(data.driver);
              // ✅ FIX : status = approbation ("approved"), isOnline/is_online = statut en ligne
              // On ignore une réponse partie AVANT le clic en ligne/hors ligne
              // pour ne pas faire clignoter le bouton.
              if (Date.now() >= statusGuardUntil.current) {
                setIsOnline(data.driver.isOnline === true || data.driver.is_online === true);
              }
              return;
            }
          } else if (response.status === 404 && attempts === maxAttempts - 1 && state.currentDriver) {
            const tempDriver: Driver = {
              id: state.currentDriver.id,
              full_name: state.currentDriver.name || 'Conducteur',
              name: state.currentDriver.name,
              phone: state.currentDriver.phone || '',
              balance: 0,
              earningsBalance: 0,
              bonusBalance: 0,
              status: 'offline',
              isApproved: state.currentDriver.isApproved ?? false,
              rating: state.currentDriver.rating || 5.0,
              totalRides: state.currentDriver.totalRides || 0,
              vehicle: {
                make: state.currentDriver.vehicleInfo?.make,
                model: state.currentDriver.vehicleInfo?.model,
                color: state.currentDriver.vehicleInfo?.color,
                plate: state.currentDriver.vehicleInfo?.plate,
                category: state.currentDriver.vehicleInfo?.type,
              },
              accountType: 'prepaid'
            };
            setDriver(tempDriver);
            setIsOnline(false);
            toast.error('Profil partiellement chargé.', { duration: 5000 });
            return;
          }
        } catch (error) {
          console.error(`Erreur chargement conducteur (tentative ${attempts + 1}):`, error);
        }
        attempts++;
      }
      toast.error('Erreur de chargement du profil. Veuillez actualiser la page.');
    };

    loadDriver();
  }, [state.currentDriver?.id, refreshKey]); // ✅ refreshKey déclenche un rechargement

  // ============================================================
  // 2. Vérifier URL params au démarrage (app ouverte depuis notification)
  // ============================================================
  useEffect(() => {
    if (!driver?.id) return;

    // 🔔 App ouverte en touchant une notification native (app fermée) :
    // le payload est mémorisé par lib/native-push.ts avant le chargement.
    const pushedRide = consumePendingPushRide();
    if (pushedRide) {
      console.log('🔗 App ouverte depuis une notification native, rideId:', pushedRide.rideId);
      setPendingRideRequest(buildRideRequest(pushedRide));
    }

    const params = new URLSearchParams(window.location.search);
    const rideId = params.get('rideId');
    const action = params.get('action');

    if (rideId && action === 'new_ride') {
      console.log('🔗 App ouverte depuis notification, rideId:', rideId);
      fetch(
        `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/${rideId}`,
        { headers: { 'Authorization': `Bearer ${publicAnonKey}` } }
      ).then(r => r.json()).then(data => {
        if (data.success && data.ride) {
          setPendingRideRequest(buildRideRequest(data.ride));
          window.history.replaceState({}, '', '/app/driver');
        }
      }).catch(e => console.error('Erreur récupération course depuis URL:', e));
    }
  }, [driver?.id]);

  // ============================================================
  // 3. Initialiser FCM + écouter messages foreground + SW
  // ============================================================
  useEffect(() => {
    if (!driver?.id) return;

    // 🔔 Déverrouiller l'audio mobile dès l'ouverture du tableau de bord
    // (sans geste utilisateur, la sonnerie reste muette sur téléphone)
    unlockMobileAudio();
    preloadVoices();

    // Ferme la course affichée — uniquement si le push la concerne vraiment.
    const dismissPendingRide = (rideId?: string) => {
      const current = pendingRideRequestRef.current;
      if (current?.id && rideId && String(current.id) !== String(rideId)) {
        console.log('⏭️ Dismiss ignoré : concerne une autre course', rideId, '≠', current.id);
        return;
      }
      setPendingRideRequest(null);
      stopAllNotifications();
    };

    // Écouter les messages du Service Worker (app en arrière-plan)
   const handleSWMessage = (event: MessageEvent) => {
  const { type, detail } = event.data || {};
  console.log('📬 Message SW reçu:', type);

  if (type === 'NEW_RIDE_REQUEST' && detail?.rideId) {
    console.log('🚕 Nouvelle course via SW:', detail.rideId);
    setPendingRideRequest(buildRideRequest(detail));
  }

  if (type === 'DECLINE_RIDE' || type === 'RIDE_DISMISSED') {
    dismissPendingRide(detail?.rideId || detail?.id);
  }
};
    navigator.serviceWorker?.addEventListener('message', handleSWMessage);

    // Écouter l'événement custom FCM foreground
    const handleFCMRide = (event: any) => {
      console.log('🔔 FCM nouvelle course (foreground):', event.detail);
      setPendingRideRequest(buildRideRequest(event.detail));
    };
    window.addEventListener('fcm-new-ride-request', handleFCMRide);

    // Écouter fermeture notification (course prise/annulée)
    const handleRideDismissed = (event: any) => {
      const dismissedId = event?.detail?.rideId || event?.detail?.id;
      console.log('⏹️ Course dismissée:', dismissedId || '(sans id)');
      dismissPendingRide(dismissedId);
    };
    window.addEventListener('fcm-ride-dismissed', handleRideDismissed);

    // 📅 Réservation attribuée par l'admin (foreground) → toast + pastille + cloche
    const handleReservationAssigned = (event: any) => {
      console.log('📅 Réservation attribuée (foreground):', event.detail);
      toast.success('Nouvelle réservation proposée — ouvrez Mes réservations pour accepter');
      try {
        addLocalNotification(
          'drivers',
          '📅 Réservation proposée',
          'L’admin vous a proposé une course à l’avance. Ouvrez Mes réservations pour accepter.',
          `res_proposed_${event.detail?.reservationId || Date.now()}`
        );
      } catch {}
      setRefreshKey((k) => k + 1);
    };
    window.addEventListener('fcm-reservation-assigned', handleReservationAssigned);

    // 🚖 Réservation arrivée à l'heure : la course est DÉJÀ attribuée.
    // On ouvre directement la navigation + on joue la sonnerie et l'annonce
    // (auparavant le push `reservation_started` n'était traité par personne et
    // le chauffeur ne voyait rien à l'heure prévue).
    const handleReservationStarted = async (event: any) => {
      const rideId = event?.detail?.rideId;
      if (!rideId) return;
      console.log('🚖 Réservation démarrée:', rideId);
      try {
        const res = await fetch(
          `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/${rideId}`,
          { headers: { Authorization: `Bearer ${publicAnonKey}` } },
        );
        const data = await res.json();
        const ride = data?.ride;
        if (!ride || !['accepted', 'enroute', 'arrived', 'in_progress'].includes(ride.status)) return;

        const num = (value: any, fallback: number) => {
          const n = Number(value);
          return Number.isFinite(n) ? n : fallback;
        };
        const pickup = {
          lat: num(ride.pickup?.coordinates?.lat ?? ride.pickup?.lat ?? ride.pickupLat, -4.3276),
          lng: num(ride.pickup?.coordinates?.lng ?? ride.pickup?.lng ?? ride.pickupLng, 15.3136),
          address: ride.pickupAddress || ride.pickup?.address || ride.pickup?.name || 'Point de départ',
        };
        const destination = {
          lat: num(ride.destination?.coordinates?.lat ?? ride.destination?.lat ?? ride.destinationLat, -4.3276),
          lng: num(ride.destination?.coordinates?.lng ?? ride.destination?.lng ?? ride.destinationLng, 15.3136),
          address: ride.destinationAddress || ride.destination?.address || ride.destination?.name || 'Destination',
        };

        setCurrentRide({
          ...ride,
          pickup,
          destination,
          status: 'accepted',
        } as any);

        // 🔔 Sonnerie + annonce vocale (mêmes réglages que la carte de course).
        // ⚠️ Course déjà attribuée : la sonnerie doit s'arrêter d'elle-même
        // (sinon elle bouclait indéfiniment, même après « Démarrer la course »).
        void playRideNotification({
          passengerName: ride.passengerName,
          pickup: pickup.address,
          destination: destination.address,
          distance: Number(ride.distance) || 0,
          estimatedEarnings: Number(ride.estimatedPrice) || 0,
        }, { stopRingAfterMs: 8000 }).catch(() => undefined);

        setCurrentScreen('driver-navigation');
        toast.success('Course réservée : en route vers le client 🚗');
      } catch (e) {
        console.warn('⚠️ Ouverture de la course réservée impossible:', e);
      }
    };
    window.addEventListener('fcm-reservation-started', handleReservationStarted);

    // Initialiser FCM et démarrer le listener foreground
    const initFCM = async () => {
      try {
        // ✅ Pré-charger les voix TTS dès le démarrage (améliore réactivité 1ère notification)
        preloadVoices();

        // 📱 APK : le FCM **web** n'existe pas dans la WebView (pas de
        // `Notification`/`PushManager`). Le push natif est déjà enregistré par
        // `initNativePush()` dans DriverApp : appeler le chemin web ici ne
        // produisait que des erreurs (« Notification is not defined ») et
        // pouvait effacer l'état local d'enregistrement.
        if (isNativeApp()) {
          console.log('ℹ️ [FCM] App native : push géré par initNativePush (pas de FCM web)');
          return;
        }

        const success = await registerDriverFCMToken(driver.id);
        if (!success) {
          console.warn('⚠️ Échec enregistrement FCM');
          return;
        }
        console.log('✅ FCM configuré avec succès pour driver', driver.id);
        // listenToFCMMessages est déjà appelé dans registerDriverFCMToken (driver-fcm.ts)
      } catch (error) {
        console.error('❌ Erreur initialisation FCM:', error);
      }
    };
    initFCM();

    // Polling de secours (toutes les 8s) + vérification immédiate au montage
    // → sans ça, une course arrivée juste avant l'ouverture du dashboard
    //   n'était vue qu'après 10 secondes.
    const checkPendingRide = async () => {
      try {
        const res = await fetch(
          `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/pending/${driver.id}`,
          { headers: { 'Authorization': `Bearer ${publicAnonKey}` } }
        );
        const data = await res.json();
        if (data.success && data.ride && data.ride.type !== 'transfer_ride_request') {
          console.log('📋 Course en attente trouvée via polling:', data.ride.id);
          setPendingRideRequest((prev) => prev || buildRideRequest(data.ride));
        }
      } catch (e) {}
    };

    void checkPendingRide();
    const poll = setInterval(checkPendingRide, 8000);

    return () => {
      navigator.serviceWorker?.removeEventListener('message', handleSWMessage);
      window.removeEventListener('fcm-new-ride-request', handleFCMRide);
      window.removeEventListener('fcm-ride-dismissed', handleRideDismissed);
      window.removeEventListener('fcm-reservation-assigned', handleReservationAssigned);
      window.removeEventListener('fcm-reservation-started', handleReservationStarted);
      clearInterval(poll);
    };
  }, [driver?.id]);

  // ============================================================
  // ✅ Filet de sécurité : course pré-attribuée (réservation) visible
  // même si le push `reservation_started` n'a pas été reçu.
  // Le dashboard interroge l'API toutes les 8 s et ouvre la navigation
  // dès qu'une course active est liée au chauffeur.
  // ============================================================
  useEffect(() => {
    if (!driver?.id) return;
    let stopped = false;
    const checkActiveRide = async () => {
      try {
        const res = await fetch(
          `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/active/${driver.id}`,
          { headers: { Authorization: `Bearer ${publicAnonKey}` } },
        );
        const data = await res.json();
        const ride = data?.ride;
        if (stopped || !data?.success) return;
        if (!ride?.id) {
          // Le serveur ne connaît plus de course active (clôturée par le
          // chauffeur, l'admin ou le balayage) : on retire la carte locale.
          const local = activeRideRef.current;
          if (local?.id && ['accepted', 'enroute', 'arrived', 'in_progress', 'started', 'waiting'].includes(String(local.status))) {
            clearCurrentRide?.();
            activeRideFallbackRef.current = null;
          }
          return;
        }
        if (!['accepted', 'enroute', 'arrived', 'in_progress', 'started', 'waiting'].includes(ride.status)) return;

        // Toujours rafraîchir l'état local avec la version serveur (statut,
        // prix, adresses). On ne force plus `status: 'accepted'` : une course
        // déjà démarrée doit rester `in_progress`.
        setCurrentRide({ ...ride } as any);

        // Première détection : on ouvre directement la navigation.
        // Si la course est déjà connue, le tableau de bord affiche la carte
        // « Course en cours » avec les boutons Reprendre / Clôturer.
        if (activeRideFallbackRef.current !== ride.id) {
          activeRideFallbackRef.current = ride.id;
          if (activeRideRef.current?.id !== ride.id) {
            setCurrentScreen('driver-navigation');
            toast.success('Course en cours récupérée — reprise de la navigation 🚖');
            // Sonnerie brève : la course est déjà attribuée (rien à accepter).
            void playRideNotification({
              passengerName: ride.passengerName,
              pickup: ride.pickupAddress || ride.pickup?.address || 'Point de départ',
              destination: ride.destinationAddress || ride.destination?.address || 'Destination',
              distance: Number(ride.distance) || 0,
              estimatedEarnings: Number(ride.estimatedPrice) || 0,
            }, { stopRingAfterMs: 8000 }).catch(() => undefined);
          }
        }
      } catch {
        // réseau instable : on réessaiera au prochain tick
      }
    };
    void checkActiveRide();
    const iv = setInterval(checkActiveRide, 8000);
    return () => {
      stopped = true;
      clearInterval(iv);
    };
  }, [driver?.id, clearCurrentRide]);

  // 🔄 Proposition de TRANSFERT (course en cours à reprendre)
  const [transferProposal, setTransferProposal] = useState<any | null>(null);
  const [actingTransfer, setActingTransfer] = useState(false);
  useEffect(() => {
    if (!driver?.id) return;
    const check = async () => {
      try {
        const res = await fetch(
          `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/pending/${driver.id}`,
          { headers: { 'Authorization': `Bearer ${publicAnonKey}` } }
        );
        const data = await res.json();
        if (data.success && data.ride?.type === 'transfer_ride_request') {
          setTransferProposal((prev: any) => {
            if (!prev || prev.rideId !== data.ride.rideId) {
              toast.info('🔄 Transfert de course proposé — acceptez pour reprendre');
            }
            return data.ride;
          });
        } else {
          setTransferProposal(null);
        }
      } catch {}
    };
    check();
    const iv = setInterval(check, 10000);
    return () => clearInterval(iv);
  }, [driver?.id]);

  const answerTransfer = async (accept: boolean) => {
    if (!transferProposal?.rideId || !driver?.id) return;
    setActingTransfer(true);
    try {
      const resp = await fetch(
        `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/${transferProposal.rideId}/transfer/${accept ? 'accept' : 'decline'}`,
        {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${publicAnonKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ driverId: driver.id }),
        }
      );
      const j = await resp.json();
      if (!resp.ok || !j.success) throw new Error(j.error || 'Erreur');
      if (accept) {
        toast.success('Transfert accepté ✓ — la course est à vous');
        if (j.ride && setCurrentRide) {
          setCurrentRide({ ...j.ride, createdAt: new Date(j.ride.createdAt || Date.now()) } as any);
          setCurrentScreen('driver-active-ride');
        }
      } else {
        toast.success('Transfert refusé');
      }
      setTransferProposal(null);
      setRefreshKey((k) => k + 1);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erreur');
    } finally {
      setActingTransfer(false);
    }
  };

  // 3b. Watcher: quand une notif est visible, vérifier toutes les 3s si la course est encore disponible
  useEffect(() => {
    if (!pendingRideRequest?.id) return;

    const rideId = pendingRideRequest.id;
    console.log(`👁️ Watcher actif pour course ${rideId}`);

    const checkRideTaken = setInterval(async () => {
      try {
        const res = await fetch(
          `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/${rideId}`,
          { headers: { 'Authorization': `Bearer ${publicAnonKey}` } }
        );
        const data = await res.json();
        if (data.success && data.ride) {
          const status = data.ride.status;
          // Si la course n'est plus en recherche → la dismisser
          if (status && status !== 'searching' && status !== 'pending') {
            console.log(`🚫 [WATCHER] Course ${rideId} prise/annulée (status: ${status}) → dismissing`);
            setPendingRideRequest(null);
            stopAllNotifications();
            if (status === 'accepted') {
              toast.info('Cette course a été acceptée par un autre chauffeur.');
            }
          }
        }
      } catch (e) {}
    }, 3000);

    return () => clearInterval(checkRideTaken);
  }, [pendingRideRequest?.id]);

  // ============================================================
  // 4. GPS tracking quand EN LIGNE
  // ============================================================
  useEffect(() => {
    if (!isOnline || !driver?.id) return;

    console.log('📍 Conducteur EN LIGNE - Démarrage GPS tracking...');

    gpsTracker.start({
      onPositionUpdate: (position) => {
        const location = { lat: position.lat, lng: position.lng };
        setCurrentLocation(location);
        setGpsAccuracy(position.accuracy);

        reverseGeocode(position.lat, position.lng).then(address => {
          setCurrentAddress(address);
        });

        const now = Date.now();
        const lastUpdate = parseInt(sessionStorage.getItem('lastLocationUpdate') || '0');
        const lastSentPos = JSON.parse(sessionStorage.getItem('lastSentLocation') || 'null');

        // Course active = le passager suit le véhicule → envoi fréquent (~5s)
        const activeRide = activeRideRef.current;
        const hasActiveRide = !!activeRide && ['accepted', 'in_progress'].includes(activeRide.status);

        // Déplacement significatif (> ~15m) pour éviter les envois inutiles
        const movedEnough = lastSentPos
          ? (Math.abs(location.lat - lastSentPos.lat) > 0.00015 || Math.abs(location.lng - lastSentPos.lng) > 0.00015)
          : true;

        const throttleMs = hasActiveRide ? 5000 : 30000;
        const shouldSend = (now - lastUpdate > throttleMs) && (movedEnough || hasActiveRide);

        if (shouldSend) {
          updateDriverLocation(driver.id, location);
          sessionStorage.setItem('lastLocationUpdate', now.toString());
          sessionStorage.setItem('lastSentLocation', JSON.stringify(location));
        }
      },
      onError: (error) => {
        console.error('❌ Erreur GPS:', error);
      }
    });

    return () => {
      console.log('🛑 Arrêt GPS tracking');
      gpsTracker.stop();
    };
  }, [isOnline, driver?.id]);

  // ============================================================
  // 4bis. iOS natif : géolocalisation en arrière-plan (CLLocationManager)
  // ============================================================
  useEffect(() => {
    if (!isOnline || !driver?.id) return;
    if (!isIOSNativePlatform()) return;

    let active = true;
    let tokenTimer: number | undefined;
    const apiBaseUrl = `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52`;

    const startBackground = async () => {
      try {
        const session = await getFreshSession();
        if (!active || !session?.access_token) return;

        const started = await startDriverBackgroundLocation({
          driverId: driver.id,
          accessToken: session.access_token,
          apiBaseUrl,
          minIntervalMs: 5000,
          minDistanceMeters: 10,
        });
        if (!started || !active) return;

        // Rafraîchit le jeton Supabase toutes les 5 min pour les longues sessions.
        tokenTimer = window.setInterval(async () => {
          const fresh = await getFreshSession();
          if (fresh?.access_token && active) {
            await updateDriverBackgroundLocationToken(fresh.access_token);
          }
        }, 5 * 60 * 1000);
      } catch (error) {
        console.warn('⚠️ [iOS BACKGROUND] Démarrage géolocalisation arrière-plan impossible:', error);
      }
    };

    void startBackground();

    return () => {
      active = false;
      if (tokenTimer) window.clearInterval(tokenTimer);
      void stopDriverBackgroundLocation();
    };
  }, [isOnline, driver?.id]);

  const updateDriverLocation = async (driverId: string, location: { lat: number; lng: number }) => {
    try {
      await fetch(
        `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/drivers/${driverId}/location`,
        {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${publicAnonKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ latitude: location.lat, longitude: location.lng })
        }
      );
    } catch (error) {
      console.error('❌ Erreur envoi position:', error);
    }
  };

  // ⚡ Bascule en ligne / hors ligne : action immédiate (optimiste), position
  // GPS récupérée sans bloquer l'interface (4 s maximum) et un seul appel à la fois.
  const [statusPending, setStatusPending] = useState(false);
  /** Empêche un rafraîchissement lancé avant le clic d'écraser l'état optimiste. */
  const statusGuardUntil = useRef(0);

  const getLastKnownLocation = (): { lat: number; lng: number } | null => {
    const anyDriver = driver as any;
    const raw = anyDriver?.location || anyDriver?.lastLocation || anyDriver?.currentLocation;
    if (!raw) return null;
    const lat = Number(raw.lat ?? raw.latitude);
    const lng = Number(raw.lng ?? raw.longitude);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  };

  const getQuickPosition = (): Promise<{ lat: number; lng: number } | null> =>
    new Promise((resolve) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        resolve(getLastKnownLocation());
        return;
      }

      let settled = false;
      const finish = (value: { lat: number; lng: number } | null) => {
        if (settled) return;
        settled = true;
        resolve(value ?? getLastKnownLocation());
      };

      // Filet de sécurité : l'interface ne doit jamais attendre plus de 4 s.
      const guard = window.setTimeout(() => finish(null), 4_000);

      navigator.geolocation.getCurrentPosition(
        (position) => {
          window.clearTimeout(guard);
          finish({ lat: position.coords.latitude, lng: position.coords.longitude });
        },
        () => {
          window.clearTimeout(guard);
          // Pas de GPS : on réutilise la dernière position connue du chauffeur.
          finish(null);
        },
        { enableHighAccuracy: false, maximumAge: 120_000, timeout: 3_500 },
      );
    });

  const handleToggleOnline = async () => {
    if (!driver || statusPending) return;

    const nextOnline = !isOnline;
    const minimumCredit = getMinimumCreditForCategory(driver.vehicle?.category || 'smart_standard');
    if (nextOnline && (driver.balance || 0) < minimumCredit) {
      toast.error(`Solde insuffisant ! Minimum ${minimumCredit.toLocaleString('fr-FR')} CDF requis.`);
      setShowWalletManager(true);
      return;
    }

    const previous = isOnline;
    // ✅ Retour visuel immédiat : un seul clic suffit, plus d'attente GPS.
    setIsOnline(nextOnline);
    setStatusPending(true);
    statusGuardUntil.current = Date.now() + 4_000;

    try {
      const location = nextOnline ? await getQuickPosition() : null;

      const response = await fetch(
        `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/drivers/${driver.id}/status`,
        {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${publicAnonKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nextOnline ? 'online' : 'offline', location })
        }
      );

      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        setIsOnline(previous);
        toast.error(payload?.error || 'Erreur lors du changement de statut');
        return;
      }

      setIsOnline(typeof payload?.isOnline === 'boolean' ? payload.isOnline : nextOnline);
      toast.success(nextOnline ? 'Vous êtes maintenant en ligne' : 'Vous êtes maintenant hors ligne');
    } catch (error) {
      setIsOnline(previous);
      toast.error('Erreur lors du changement de statut');
    } finally {
      setStatusPending(false);
    }
  };

  // 🚦 Course active bloquée : le chauffeur peut la clôturer directement
  // depuis le tableau de bord, sans devoir rouvrir la navigation GPS.
  const activeRide: any = state.currentRide;
  const activeRideLive = !!activeRide?.id && ['accepted', 'enroute', 'arrived', 'in_progress', 'started', 'waiting'].includes(String(activeRide.status));
  const activeRideScheduledTotal = Number(activeRide?.scheduledTotalPrice) || 0;
  const activeRideDeposit = Number(activeRide?.scheduledDepositPaid) || 0;
  const activeRideDue = activeRideScheduledTotal > 0
    ? Math.max(0, activeRideScheduledTotal - activeRideDeposit)
    : Number(activeRide?.actualPrice || activeRide?.finalPrice || activeRide?.totalPrice || activeRide?.estimatedPrice || 0);

  const handleCloseActiveRide = async () => {
    if (!driver?.id || !activeRide?.id || closingActiveRide) return;
    const confirmed = window.confirm(
      `Clôturer cette course ?\n\n${activeRide.pickupAddress || activeRide.pickup?.address || 'Départ'} → ${activeRide.destinationAddress || activeRide.destination?.address || 'Destination'}\nReste à percevoir : ${activeRideDue.toLocaleString('fr-FR')} CDF`,
    );
    if (!confirmed) return;

    setClosingActiveRide(true);
    try {
      const response = await fetch(
        `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/complete`,
        {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${publicAnonKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rideId: activeRide.id,
            driverId: driver.id,
            actualCost: activeRideDue,
            endLocation: currentLocation || undefined,
          }),
        },
      );
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) {
        throw new Error(data?.error || `Erreur ${response.status}`);
      }
      toast.success('Course clôturée — le passager peut payer');
      clearCurrentRide?.();
      setCurrentScreen('driver-dashboard');
    } catch ( error ) {
      console.error('❌ Clôture de la course active:', error);
      toast.error(error instanceof Error ? error.message : 'Impossible de clôturer la course');
    } finally {
      setClosingActiveRide(false);
    }
  };

  if (!driver) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-gray-600">Chargement...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 pb-20">
      {/* Header */}
      <div className="bg-gradient-to-r from-primary to-primary-dark text-white px-4 py-6 pt-safe">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div
              className={`w-12 h-12 bg-white/20 rounded-full flex items-center justify-center overflow-hidden flex-shrink-0 ${(driver.photo || (driver as any).photo_url || (driver as any).profile_photo) ? 'cursor-pointer' : ''}`}
              onClick={() => { if (driver.photo || (driver as any).photo_url || (driver as any).profile_photo) setShowPhotoModal(true); }}
            >
              {(driver.photo || (driver as any).photo_url || (driver as any).profile_photo) ? (
                <img
                  src={driver.photo || (driver as any).photo_url || (driver as any).profile_photo}
                  alt={driver.full_name || driver.name || 'Photo'}
                  className="w-full h-full object-cover"
                  onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                />
              ) : (
                <User className="w-6 h-6" />
              )}
            </div>
            <div>
              <h1 className="text-lg font-bold">{driver.full_name || driver.name}</h1>
              <p className="text-sm opacity-90">{driver.phone}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {/* 🔔 Notifications admin */}
            <NotificationBell target="drivers" dark onOpen={() => setCurrentScreen('driver-notifications')} />
            {/* 🌙 Dark mode toggle */}
            <button
              onClick={toggleDark}
              title={isDark ? 'Mode clair' : 'Mode sombre'}
              className="w-9 h-9 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center transition-colors flex-shrink-0"
            >
              <span className="text-lg leading-none">{isDark ? '☀️' : '🌙'}</span>
            </button>

            <button
              onClick={handleToggleOnline}
              disabled={statusPending}
              aria-busy={statusPending}
              className={`px-4 py-2 rounded-lg font-medium shadow-lg transition-all duration-150 active:scale-95 touch-manipulation select-none ${
                isOnline ? 'bg-green-500 text-white hover:bg-green-600' : 'bg-white text-primary hover:bg-gray-50 border-2 border-white'
              } ${statusPending ? 'opacity-70 cursor-wait' : ''}`}
            >
              <Power className={`w-4 h-4 inline mr-1 ${statusPending ? 'animate-pulse' : ''}`} />
              {statusPending ? '...' : isOnline ? 'EN LIGNE' : 'HORS LIGNE'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div className="bg-white/10 backdrop-blur rounded-lg p-3">
            <div className="flex items-center gap-2 mb-1">
              <Star className="w-4 h-4 text-yellow-300" />
              <span className="text-xs opacity-80">Note</span>
            </div>
            {/* ✅ FIX : (0).toFixed(1) = "0.0" est truthy → fallback ne s'activait jamais */}
            <p className="text-xl font-bold">
              {(driver.ratedRidesCount || driver.rating_count || 0) > 0
                ? Number(driver.rating).toFixed(1)
                : '—'}
            </p>
          </div>
          <div className="bg-white/10 backdrop-blur rounded-lg p-3">
            <div className="flex items-center gap-2 mb-1">
              <Navigation className="w-4 h-4" />
              <span className="text-xs opacity-80">Courses</span>
            </div>
            {/* ✅ FIX Bug 2 : total de l'historique (complétées + annulées), pas seulement les complétées */}
            <p className="text-xl font-bold">
              {rideHistory.length > 0 ? rideHistory.length : (rideStats.total.count || driver.totalRides || (driver as any).total_rides || 0)}
            </p>
          </div>
          <div className="bg-white/10 backdrop-blur rounded-lg p-3">
            <div className="flex items-center gap-2 mb-1">
              <DollarSign className="w-4 h-4" />
              <span className="text-xs opacity-80">Gains</span>
            </div>
            <p className="text-lg font-bold">{showBalance ? (rideStats.total.earnings || 0).toLocaleString('fr-FR') : '••••'}</p>
          </div>
        </div>
      </div>

      {/* Contenu */}
      <div className="p-4 space-y-4">
        {activeTab === 'home' && (
          <>
            {/* 🔇 Consigne voix (une seule fois) — la sonnerie, elle, fonctionne */}
            {showVoiceHint && (
              <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 flex items-start gap-2">
                <span className="text-lg leading-none">🔇</span>
                <div className="flex-1">
                  <p className="text-sm font-semibold text-amber-900">
                    La voix ne peut pas parler sur ce téléphone
                  </p>
                  <p className="text-xs text-amber-800 mt-1">
                    Les nouvelles courses sonnent normalement. Pour entendre l'annonce,
                    installez une voix française : <strong>Paramètres Android → Synthèse
                    vocale → Voix françaises</strong> (ou « Sortie texte-parole »).
                  </p>
                </div>
                <button
                  onClick={dismissVoiceHint}
                  className="text-amber-800 text-xs font-bold px-2 py-1 rounded-lg hover:bg-amber-100"
                >
                  OK
                </button>
              </div>
            )}

            {/* 🔄 Transfert proposé — reprendre une course en cours */}
            {transferProposal && (
              <div className="bg-orange-500 text-white rounded-2xl p-4 shadow-lg">
                <p className="font-bold text-sm">🔄 Transfert de course proposé</p>
                <p className="text-xs text-white/90 mt-1">
                  {transferProposal.pickupName || 'Départ'} → {transferProposal.destinationName || 'Destination'}
                  {transferProposal.reason ? ` · Motif : ${transferProposal.reason}` : ''}
                </p>
                <div className="flex gap-2 mt-3">
                  <button
                    disabled={actingTransfer}
                    onClick={() => answerTransfer(true)}
                    className="flex-1 py-2 rounded-xl bg-white text-orange-700 text-sm font-bold disabled:opacity-60"
                  >
                    ✓ Reprendre
                  </button>
                  <button
                    disabled={actingTransfer}
                    onClick={() => answerTransfer(false)}
                    className="flex-1 py-2 rounded-xl border-2 border-white/70 text-white text-sm font-bold disabled:opacity-60"
                  >
                    ✕ Refuser
                  </button>
                </div>
              </div>
            )}
            {/* 📅 Réservations proposées — bannière visible */}
            {pendingReservations > 0 && (
              <button
                onClick={() => setCurrentScreen('driver-scheduled-rides')}
                className="w-full text-left bg-purple-600 hover:bg-purple-700 text-white rounded-2xl p-4 shadow-lg transition-colors"
              >
                <p className="font-bold text-sm">
                  📅 {pendingReservations} réservation{pendingReservations > 1 ? 's' : ''} à confirmer
                </p>
                <p className="text-xs text-white/85 mt-0.5">
                  L’admin vous a proposé des courses à l’avance — touchez pour accepter.
                </p>
              </button>
            )}
            {(driver.balance || 0) < getMinimumCreditForCategory(driver.vehicle?.category || 'smart_standard') && (
              <Card className="p-4 bg-orange-50 border-orange-200">
                <div className="flex items-start gap-3">
                  <AlertCircle className="w-5 h-5 text-orange-600 flex-shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <p className="text-sm font-medium text-orange-900">Solde de crédit insuffisant</p>
                    <p className="text-xs text-orange-700 mt-1">
                      Minimum requis : {getMinimumCreditForCategory(driver.vehicle?.category || 'smart_standard').toLocaleString('fr-FR')} CDF
                      {' '}(15% du tarif de base {driver.vehicle?.category ? `— ${driver.vehicle.category.replace('smart_', '')}` : ''}).
                      Rechargez votre compte pour vous mettre en ligne.
                    </p>
                    <Button onClick={() => setShowWalletManager(true)} size="sm" className="mt-2 bg-orange-600 hover:bg-orange-700">
                      <Wallet className="w-4 h-4 mr-2" />
                      Recharger maintenant
                    </Button>
                  </div>
                </div>
              </Card>
            )}

            {/* 🚦 Course active : toujours visible sur le tableau de bord.
                Si le chauffeur a quitté la navigation ou si l'écran a été
                rechargé, il peut reprendre ou clôturer sans rester bloqué. */}
            {activeRideLive && (
              <Card className="p-4 bg-amber-50 border-amber-300">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 bg-amber-500 rounded-full flex items-center justify-center flex-shrink-0">
                    <Navigation className="w-5 h-5 text-white" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-bold text-amber-900">Course en cours</h3>
                      <span className="text-[10px] font-bold uppercase bg-amber-200 text-amber-900 px-2 py-0.5 rounded-full">
                        {activeRide.status === 'in_progress' || activeRide.status === 'started'
                          ? 'En course'
                          : activeRide.status === 'arrived'
                            ? 'Chauffeur arrivé'
                            : 'En route'}
                      </span>
                    </div>
                    <p className="text-sm text-amber-900 font-medium mt-1 truncate">
                      {activeRide.passengerName || activeRide.passenger?.name || 'Passager'}
                    </p>
                    <p className="text-xs text-amber-800 mt-0.5 break-words">
                      {activeRide.pickupAddress || activeRide.pickup?.address || activeRide.pickup?.name || 'Départ'}
                      {' → '}
                      {activeRide.destinationAddress || activeRide.destination?.address || activeRide.destination?.name || 'Destination'}
                    </p>
                    <p className="text-sm font-bold text-amber-900 mt-2">
                      Reste à percevoir : {activeRideDue.toLocaleString('fr-FR')} CDF
                    </p>
                    <div className="flex flex-wrap gap-2 mt-3">
                      <Button
                        size="sm"
                        onClick={() => setCurrentScreen('driver-navigation')}
                        className="bg-amber-600 hover:bg-amber-700"
                      >
                        Reprendre la course
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={closingActiveRide}
                        onClick={handleCloseActiveRide}
                        className="border-amber-400 text-amber-900 hover:bg-amber-100"
                      >
                        {closingActiveRide ? 'Clôture…' : 'Clôturer la course'}
                      </Button>
                    </div>
                  </div>
                </div>
              </Card>
            )}

            {/* ✅ NOUVEAU : Bandeau marketing gains & avantages, avec carrousel photos */}
            <Card className="p-4 bg-gradient-to-r from-cyan-600 to-blue-600 text-white border-none overflow-hidden">
              <div className="flex items-center gap-2 mb-1.5">
                <TrendingUp className="w-4 h-4" />
                <h3 className="font-semibold text-sm">Vous gardez 85% de chaque course</h3>
              </div>
              <p className="text-xs text-white/85 mb-3">Plus vous roulez, plus vous gagnez. Aucun frais caché, paiement instantané après chaque course.</p>

              {/* ✅ Carrousel photos chauffeurs */}
              <div className="relative w-full h-24 rounded-xl overflow-hidden mb-3">
                {EARNINGS_IMAGES.map((img, i) => (
                  <img
                    key={img}
                    src={img}
                    alt="Chauffeur SmartCabb satisfait"
                    className="absolute inset-0 w-full h-full object-cover transition-opacity duration-1000"
                    style={{ opacity: earningsImgIndex === i ? 1 : 0 }}
                  />
                ))}
                <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/0 to-transparent" />
                <p className="absolute bottom-1.5 left-2.5 text-[11px] font-semibold drop-shadow">Rejoignez nos chauffeurs partenaires</p>
                <div className="absolute bottom-1.5 right-2.5 flex gap-1">
                  {EARNINGS_IMAGES.map((_, i) => (
                    <span key={i} className={`h-1 rounded-full transition-all ${earningsImgIndex === i ? 'w-5 bg-white' : 'w-1.5 bg-white/50'}`} />
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {['85% pour vous', '0 frais cachés', 'Support 24/7', 'Bonus fidélité'].map((tag, i) => (
                  <span key={i} className="text-[11px] font-medium bg-white/15 px-2.5 py-1 rounded-full">{tag}</span>
                ))}
              </div>
            </Card>

            {/* ✅ Mes Soldes — version compacte (3 colonnes au lieu de 3 cases empilées) */}
            <Card className="p-3">
              <div className="flex items-center justify-between mb-2">
                <h3 className="font-semibold text-gray-900 text-sm">
                  Mes Soldes <span className="row-subtitle font-normal">(CDF)</span>
                </h3>
                <button
                  onClick={() => setShowBalance(!showBalance)}
                  className="p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
                  title={showBalance ? 'Masquer les soldes' : 'Afficher les soldes'}
                >
                  {showBalance ? (
                    <svg className="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
                  ) : (
                    <svg className="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" /></svg>
                  )}
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="bg-gradient-to-br from-blue-50 to-cyan-50 p-2.5 rounded-lg border border-blue-200 min-w-0">
                  <p className="text-[10px] text-blue-600 mb-0.5 truncate">Crédit</p>
                  <p className="text-sm font-bold text-blue-900 truncate">{showBalance ? (driver.balance || 0).toLocaleString('fr-FR') : '••••'}</p>
                  <p className="text-[9px] text-blue-500 mt-1">-15%/course</p>
                </div>
                <div className="bg-gradient-to-br from-purple-50 to-violet-50 p-2.5 rounded-lg border border-purple-200 min-w-0">
                  <p className="text-[10px] text-purple-600 mb-0.5 truncate">Gains</p>
                  <p className="text-sm font-bold text-purple-900 truncate">{showBalance ? (rideStats.total.earnings || 0).toLocaleString('fr-FR') : '••••'}</p>
                  <p className="text-[9px] text-purple-500 mt-1">+85%/course</p>
                </div>
                <div className="bg-gradient-to-br from-green-50 to-emerald-50 p-2.5 rounded-lg border border-green-200 min-w-0">
                  <p className="text-[10px] text-green-600 mb-0.5 truncate">Bonus</p>
                  <p className="text-sm font-bold text-green-900 truncate">{showBalance ? (driver.bonusBalance || 0).toLocaleString('fr-FR') : '••••'}</p>
                  <p className="text-[9px] text-green-500 mt-1">Retirable</p>
                </div>
              </div>
            </Card>

            {isOnline && (
              <Card className="p-4 bg-blue-50 border-blue-200">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 bg-blue-500 rounded-full flex items-center justify-center flex-shrink-0">
                    <Navigation className="w-5 h-5 text-white" />
                  </div>
                  <div className="flex-1">
                    <h3 className="font-semibold text-blue-900 mb-1">Ma position actuelle</h3>
                    <p className="text-sm text-blue-700 font-medium">{currentAddress}</p>
                  </div>
                  <div className="w-3 h-3 bg-green-500 rounded-full animate-pulse flex-shrink-0 mt-1"></div>
                </div>
              </Card>
            )}

            <Button onClick={() => setShowWalletManager(true)} variant="outline" className="w-full" size="lg">
              <Wallet className="w-5 h-5 mr-2" />
              Gérer mon portefeuille
            </Button>

            <Card className="p-4">
              <h3 className="font-semibold text-gray-900 mb-3">Mon véhicule</h3>
              <div className="space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600">Marque / Modèle</span>
                  <span className="font-medium">{driver.vehicle?.make} {driver.vehicle?.model}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600">Plaque</span>
                  <span className="font-medium font-mono">{driver.vehicle?.plate}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600">Catégorie</span>
                  <Badge className="bg-purple-100 text-purple-700">
                    {getVehicleDisplayName(driver.vehicle?.category || 'smart_standard')}
                  </Badge>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600">Couleur</span>
                  <span className="font-medium">{driver.vehicle?.color}</span>
                </div>
              </div>
            </Card>

            <Card className="p-4">
              <h3 className="font-semibold text-gray-900 mb-3">Aujourd'hui</h3>
              <div className="grid grid-cols-3 gap-3">
                <div className="text-center">
                  <p className="text-2xl font-bold text-primary">{rideStats.today.count}</p>
                  <p className="text-xs text-gray-500">Courses</p>
                </div>
                <div className="text-center">
                  <p className="text-2xl font-bold text-green-600">{rideStats.today.earnings.toLocaleString('fr-FR')}</p>
                  <p className="text-xs text-gray-500">CDF</p>
                </div>
                <div className="text-center">
                  <p className="text-2xl font-bold text-orange-600">{isOnline ? '🟢' : '🔴'}</p>
                  <p className="text-xs text-gray-500">{isOnline ? 'En ligne' : 'Hors ligne'}</p>
                </div>
              </div>
            </Card>
          </>
        )}

        {activeTab === 'rides' && (
          <Card className="p-4">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-gray-900">Historique des courses</h3>
              {loadingHistory && (
                <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              )}
            </div>
            {rideHistory.length === 0 ? (
              <div className="text-center py-12">
                <Navigation className="w-16 h-16 mx-auto text-gray-300 mb-4" />
                <p className="text-gray-500">Aucune course pour le moment</p>
              </div>
            ) : (
              <div className="space-y-3">
                {rideHistory.map((ride: any, i: number) => {
                  const price = ride.totalPrice || ride.actualPrice || ride.estimatedPrice || 0;
                  const earning = calculateDriverEarnings(price, getCommissionRateForRide(isReservationRide(ride)));
                  // ✅ FIX Bug 3 : si la course a un startedAt, elle est "Terminée" même si status = cancelled
                  const isCompleted = ride.status === 'completed' || ride.status === 'rated' ||
                                      (ride.status === 'cancelled' && !!ride.startedAt);
                  const dateRef = ride.completedAt || ride.startedAt || ride.cancelledAt || ride.createdAt;
                  const date = new Date(dateRef);
                  const dateStr = date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
                  const timeStr = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
                  return (
                    <div key={ride.id || i} className="border border-gray-100 rounded-xl p-3 bg-gray-50">
                      <div className="flex items-start justify-between mb-2">
                        <div>
                          <p className="text-xs text-gray-500">{dateStr} à {timeStr}</p>
                          <p className="text-sm font-medium text-gray-800 truncate max-w-[180px]">
                            {ride.passengerName || 'Passager'}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className={`text-sm font-bold ${isCompleted ? 'text-green-700' : 'text-gray-500'}`}>
                            {isCompleted ? `+${earning.toLocaleString('fr-FR')} CDF` : '—'}
                          </p>
                          <span className={`text-xs px-2 py-0.5 rounded-full ${
                            isCompleted
                              ? 'bg-green-100 text-green-700'
                              : 'bg-red-100 text-red-700'
                          }`}>
                            {isCompleted ? 'Terminée' : 'Annulée'}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 text-xs text-gray-500">
                        <span className="truncate">📍 {ride.pickup?.address || ride.pickupName || '—'}</span>
                        <span>→</span>
                        <span className="truncate">🏁 {ride.destination?.address || ride.destinationName || '—'}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        )}

        {activeTab === 'earnings' && (
          <>
            <Card className="p-4 bg-gradient-to-br from-green-500 to-emerald-600 text-white">
              <h3 className="font-semibold mb-2">Gains Totaux (85%)</h3>
              {/* ✅ FIX Bug 1 : utiliser rideStats.total.earnings (calculé depuis l'historique réel)
                   PAS driver.earningsBalance (accumulé dans KV, potentiellement gonflé) */}
              <p className="text-4xl font-bold mb-1">{(rideStats.total.earnings || 0).toLocaleString('fr-FR')} CDF</p>
              <p className="text-sm opacity-90">{rideStats.total.count} course{rideStats.total.count > 1 ? 's' : ''} terminée{rideStats.total.count > 1 ? 's' : ''}</p>
            </Card>
            <Card className="p-4">
              <h3 className="font-semibold text-gray-900 mb-4">Statistiques</h3>
              <div className="space-y-4">
                {[
                  { label: "Aujourd'hui",  icon: <Clock className="w-5 h-5 text-blue-600" />,   bg: 'bg-blue-100',   stat: rideStats.today },
                  { label: 'Cette semaine', icon: <TrendingUp className="w-5 h-5 text-green-600" />, bg: 'bg-green-100', stat: rideStats.week },
                  { label: 'Ce mois',      icon: <Star className="w-5 h-5 text-orange-600" />,   bg: 'bg-orange-100', stat: rideStats.month },
                  { label: 'Total',        icon: <Star className="w-5 h-5 text-purple-600" />,   bg: 'bg-purple-100', stat: rideStats.total },
                ].map((item, i) => (
                  <div key={i} className="flex justify-between items-center">
                    <div className="flex items-center gap-3">
                      <div className={`w-10 h-10 ${item.bg} rounded-full flex items-center justify-center`}>
                        {item.icon}
                      </div>
                      <div>
                        <p className="text-sm font-medium">{item.label}</p>
                        <p className="text-xs text-gray-500">{item.stat.count} course{item.stat.count > 1 ? 's' : ''}</p>
                      </div>
                    </div>
                    <p className="font-bold text-lg">{item.stat.earnings.toLocaleString('fr-FR')} CDF</p>
                  </div>
                ))}
              </div>
            </Card>
          </>
        )}

        {activeTab === 'profile' && (
          <>
            {/* ── Actions rapides ─────────────────────────────────────── */}
            <div className="grid grid-cols-4 gap-2">
              {[
                { icon: Navigation, label: 'Courses', onClick: () => setActiveTab('rides') },
                { icon: DollarSign, label: 'Gains', onClick: () => setActiveTab('earnings') },
                { icon: Wallet, label: 'Portefeuille', onClick: () => setShowWalletManager(true) },
                { icon: SettingsIcon, label: 'Réglages', onClick: () => setCurrentScreen('driver-settings') },
              ].map((a) => (
                <button
                  key={a.label}
                  onClick={a.onClick}
                  className="flex flex-col items-center gap-1.5 py-2 rounded-xl hover:bg-gray-50 transition-colors"
                >
                  <span className="w-11 h-11 rounded-full bg-gray-100 flex items-center justify-center">
                    <a.icon className="w-5 h-5 text-gray-700" />
                  </span>
                  <span className="text-[11px] text-gray-700 font-medium">{a.label}</span>
                </button>
              ))}
            </div>

            {/* ── Note du conducteur ──────────────────────────────────── */}
            <Card className="p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-semibold text-gray-900">Ma note</h3>
                <button
                  onClick={() => setRefreshKey(k => k + 1)}
                  className="text-xs text-primary flex items-center gap-1 hover:underline"
                >
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                  Actualiser
                </button>
              </div>
              {(() => {
                const ratedCount = driver.ratedRidesCount || driver.rating_count || 0;
                const rating     = Number(driver.rating) || 0;
                const hasRating  = ratedCount > 0 && rating > 0;
                return (
                  <div className="flex items-center gap-4">
                    <div className="text-center">
                      <p className="text-4xl font-bold text-yellow-500">
                        {hasRating ? rating.toFixed(1) : '—'}
                      </p>
                      <p className="text-xs text-gray-500 mt-1">
                        {ratedCount > 0 ? `${ratedCount} évaluation${ratedCount > 1 ? 's' : ''}` : 'Pas encore noté'}
                      </p>
                    </div>
                    <div className="flex gap-1">
                      {[1,2,3,4,5].map(s => (
                        <svg key={s} width="22" height="22" viewBox="0 0 24 24"
                          fill={hasRating && s <= Math.round(rating) ? '#FBBF24' : 'none'}
                          stroke={hasRating && s <= Math.round(rating) ? '#FBBF24' : '#D1D5DB'}
                          strokeWidth="1.5">
                          <path d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
                        </svg>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </Card>

            <Card className="p-4">
              <h3 className="font-semibold text-gray-900 mb-4">Informations personnelles</h3>
              <div className="space-y-3">
                <div>
                  <p className="text-xs text-gray-500">Nom complet</p>
                  <p className="font-medium">{driver.full_name || driver.name}</p>
                </div>
                <div>
                  <p className="text-xs text-gray-500">Téléphone</p>
                  <p className="font-medium">{driver.phone}</p>
                </div>
                <div>
                  <p className="text-xs text-gray-500">Type de compte</p>
                  <Badge variant="secondary">{driver.accountType || 'prepaid'}</Badge>
                </div>
                <div>
                  <p className="text-xs text-gray-500">Statut</p>
                  <Badge className={driver.isApproved ? 'bg-green-100 text-green-700' : 'bg-orange-100 text-orange-700'}>
                    {driver.isApproved ? 'Approuvé' : 'En attente'}
                  </Badge>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div className="bg-green-50 rounded-xl p-3 text-center">
                    <p className="text-xl font-bold text-green-700">
                      {rideHistory.filter((r: any) => r.status === 'completed' || r.status === 'rated' || (r.status === 'cancelled' && !!r.startedAt)).length}
                    </p>
                    <p className="text-[11px] text-gray-500">Terminées</p>
                  </div>
                  <div className="bg-red-50 rounded-xl p-3 text-center">
                    <p className="text-xl font-bold text-red-600">
                      {rideHistory.filter((r: any) => r.status === 'cancelled' && !r.startedAt).length}
                    </p>
                    <p className="text-[11px] text-gray-500">Annulées</p>
                  </div>
                </div>
              </div>
            </Card>
            {/* ── Menu ────────────────────────────────────────────────── */}
            <Card className="p-2">
              <button
                onClick={() => setCurrentScreen('driver-profile')}
                className="w-full flex items-center gap-3 p-3 rounded-xl hover:bg-gray-50 transition-colors text-left border-b border-gray-50"
              >
                <span className="w-9 h-9 rounded-full bg-blue-100 flex items-center justify-center flex-shrink-0">
                  <User className="w-4 h-4 text-blue-600" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block row-title">Mon véhicule</span>
                  <span className="block row-subtitle truncate">
                    {driver.vehicle?.make || ''} {driver.vehicle?.model || ''} {driver.vehicle?.plate ? `· ${driver.vehicle.plate}` : ''}
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 text-gray-300 flex-shrink-0" />
              </button>
              <button
                onClick={() => setCurrentScreen('driver-notifications')}
                className="w-full flex items-center gap-3 p-3 rounded-xl hover:bg-gray-50 transition-colors text-left border-b border-gray-50"
              >
                <span className="w-9 h-9 rounded-full bg-amber-100 flex items-center justify-center flex-shrink-0">
                  <Clock className="w-4 h-4 text-amber-600" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block row-title">Notifications</span>
                  <span className="block row-subtitle truncate">Annonces SmartCabb</span>
                </span>
                <ChevronRight className="w-4 h-4 text-gray-300 flex-shrink-0" />
              </button>
              <button
                onClick={() => setCurrentScreen('driver-scheduled-rides')}
                className="w-full flex items-center gap-3 p-3 rounded-xl hover:bg-gray-50 transition-colors text-left border-b border-gray-50"
              >
                <span className="relative w-9 h-9 rounded-full bg-purple-100 flex items-center justify-center flex-shrink-0">
                  <Clock className="w-4 h-4 text-purple-600" />
                  {pendingReservations > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
                      {pendingReservations > 9 ? '9+' : pendingReservations}
                    </span>
                  )}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block row-title">Mes réservations</span>
                  <span className="block row-subtitle truncate">
                    {pendingReservations > 0 ? `${pendingReservations} à confirmer` : 'Courses attribuées à l’avance'}
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 text-gray-300 flex-shrink-0" />
              </button>
              <a
                href="tel:+243960624008"
                className="w-full flex items-center gap-3 p-3 rounded-xl hover:bg-gray-50 transition-colors text-left"
              >
                <span className="w-9 h-9 rounded-full bg-green-100 flex items-center justify-center flex-shrink-0">
                  <HelpIcon className="w-4 h-4 text-green-600" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block row-title">Assistance</span>
                  <span className="block row-subtitle truncate">+243 960 624 008</span>
                </span>
              </a>
            </Card>
            <Card className="p-4">
              <h3 className="font-semibold text-gray-900 mb-4">Paramètres</h3>
              <div className="space-y-2">
                <button
                  onClick={() => setCurrentScreen('driver-settings')}
                  className="w-full flex items-center gap-3 p-3 rounded-xl hover:bg-gray-50 transition-colors text-left border border-gray-100"
                >
                  <span className="w-9 h-9 rounded-full bg-gray-100 flex items-center justify-center flex-shrink-0">
                    <SettingsIcon className="w-4 h-4 text-gray-700" />
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block row-title">Réglages</span>
                    <span className="block row-subtitle truncate">Notifications, confidentialité, préférences</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-gray-300 flex-shrink-0" />
                </button>
                <button
                  onClick={() => setCurrentScreen('driver-profile')}
                  className="w-full flex items-center gap-3 p-3 rounded-xl hover:bg-gray-50 transition-colors text-left border border-gray-100"
                >
                  <span className="w-9 h-9 rounded-full bg-blue-100 flex items-center justify-center flex-shrink-0">
                    <User className="w-4 h-4 text-blue-600" />
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block row-title">Mon profil</span>
                    <span className="block row-subtitle truncate">Informations personnelles et véhicule</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-gray-300 flex-shrink-0" />
                </button>
                {/* ✅ Bouton Diagnostic FCM supprimé */}
                <Button
                  variant="outline"
                  className="w-full justify-start text-red-600 border-red-200 hover:bg-red-50"
                  onClick={() => {
                    if (confirm('Êtes-vous sûr de vouloir vous déconnecter ?')) {
                      localStorage.removeItem('smartcabb_token');
                      sessionStorage.clear();
                      setCurrentDriver(null);
                      setCurrentScreen('driver-login');
                      toast.success('Déconnexion réussie');
                    }
                  }}
                >
                  <Power className="w-4 h-4 mr-2" />
                  Se déconnecter
                </Button>
              </div>
            </Card>
          </>
        )}
      </div>

      {/* Bottom Navigation */}
<div className="fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 px-4 py-2 pb-safe">
  <div className="grid grid-cols-4 gap-1">
    <button
      onClick={() => setActiveTab('home')}
      className={`flex flex-col items-center py-2 px-3 rounded-lg transition-colors ${activeTab === 'home' ? 'bg-primary/10 text-primary' : 'text-gray-500 hover:bg-gray-100'}`}
    >
      <Home className="w-6 h-6 mb-1" />
      <span className="text-xs font-medium">Accueil</span>
    </button>
    <button
      onClick={() => setActiveTab('rides')}
      className={`flex flex-col items-center py-2 px-3 rounded-lg transition-colors ${activeTab === 'rides' ? 'bg-primary/10 text-primary' : 'text-gray-500 hover:bg-gray-100'}`}
    >
      <Navigation className="w-6 h-6 mb-1" />
      <span className="text-xs font-medium">Courses</span>
    </button>
    <button
      onClick={() => setActiveTab('earnings')}
      className={`flex flex-col items-center py-2 px-3 rounded-lg transition-colors ${activeTab === 'earnings' ? 'bg-primary/10 text-primary' : 'text-gray-500 hover:bg-gray-100'}`}
    >
      <DollarSign className="w-6 h-6 mb-1" />
      <span className="text-xs font-medium">Gains</span>
    </button>
    <button
      onClick={() => setActiveTab('profile')}
      className={`flex flex-col items-center py-2 px-3 rounded-lg transition-colors ${activeTab === 'profile' ? 'bg-primary/10 text-primary' : 'text-gray-500 hover:bg-gray-100'}`}
    >
      <User className="w-6 h-6 mb-1" />
      <span className="text-xs font-medium">Profil</span>
    </button>
  </div>
</div>
      

      {/* Modal Portefeuille */}
      {showWalletManager && driver && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center">
          <motion.div
            initial={{ y: '100%', opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '100%', opacity: 0 }}
            className="bg-white rounded-t-2xl sm:rounded-2xl w-full sm:max-w-lg max-h-[90vh] overflow-auto"
          >
            <div className="sticky top-0 bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between">
              <h3 className="font-bold text-lg">Portefeuille</h3>
              <button onClick={() => setShowWalletManager(false)} className="p-2 hover:bg-gray-100 rounded-lg">
                <XCircle className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 space-y-4">
              {(() => {
                const minimumCredit = getMinimumCreditForCategory(driver.vehicle?.category || 'smart_standard');
                const balance = Number(driver.balance || 0);
                const eligible = balance >= minimumCredit;
                const shortfall = Math.max(0, minimumCredit - balance);
                return (
                  <>
                    <div className="rounded-xl border border-gray-200 p-4">
                      <p className="text-sm text-gray-500">Solde du portefeuille</p>
                      <p className="text-2xl font-bold text-gray-900">
                        {balance.toLocaleString('fr-FR')} CDF
                      </p>
                      <p className={`text-xs mt-1 ${eligible ? 'text-green-700' : 'text-red-600'}`}>
                        {eligible
                          ? `Éligible aux courses — crédit minimum ${minimumCredit.toLocaleString('fr-FR')} CDF`
                          : `Non éligible — il manque ${shortfall.toLocaleString('fr-FR')} CDF (minimum ${minimumCredit.toLocaleString('fr-FR')} CDF)`}
                      </p>
                    </div>

                    <div className="rounded-xl bg-orange-50 border border-orange-200 p-4">
                      <p className="text-sm font-medium text-orange-900">Recharger par Mobile Money</p>
                      <p className="text-xs text-orange-800 mt-1">
                        Recharge libre à partir de 5 000 CDF. Le paiement est validé sur votre
                        téléphone, puis crédité automatiquement.
                      </p>
                    </div>
                  </>
                );
              })()}

              <Button
                className="w-full bg-orange-600 hover:bg-orange-700"
                size="lg"
                onClick={() => {
                  setShowWalletManager(false);
                  setCurrentScreen('driver-wallet');
                }}
              >
                <Wallet className="w-4 h-4 mr-2" />
                Recharger mon compte
              </Button>
            </div>
          </motion.div>
        </div>
      )}

      {showPhotoModal && driver && (driver.photo || (driver as any).photo_url || (driver as any).profile_photo) && (
        <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4" onClick={() => setShowPhotoModal(false)}>
          <button onClick={() => setShowPhotoModal(false)} className="absolute top-4 right-4 p-2 text-white hover:bg-white/10 rounded-full">
            <XCircle className="w-6 h-6" />
          </button>
          <img src={driver.photo || (driver as any).photo_url || (driver as any).profile_photo} alt="Photo" className="max-w-[90vw] max-h-[90vh] rounded-2xl object-contain" onClick={(e) => e.stopPropagation()} />
        </div>
      )}

      {/* Modal Diagnostic FCM */}
      {showFCMDiagnostic && driver && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg max-w-2xl w-full max-h-[90vh] overflow-auto">
            <div className="sticky top-0 bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between">
              <h3 className="font-bold text-lg">Diagnostic FCM</h3>
              <button onClick={() => setShowFCMDiagnostic(false)} className="p-2 hover:bg-gray-100 rounded-lg">
                <XCircle className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4">
              <FCMDiagnostic driverId={driver.id} driverName={driver.full_name || driver.name} />
            </div>
          </div>
        </div>
      )}

      {/* Notification de course */}
      {pendingRideRequest && (
        <RideNotification
          rideRequest={{
            id: pendingRideRequest.id,
            passengerId: pendingRideRequest.passengerId,
            passengerName: pendingRideRequest.passengerName,
            passengerPhone: pendingRideRequest.passengerPhone,
            pickup: {
              lat: pendingRideRequest.pickup.latitude,
              lng: pendingRideRequest.pickup.longitude,
              address: pendingRideRequest.pickup.address
            },
            destination: {
              lat: pendingRideRequest.dropoff.latitude,
              lng: pendingRideRequest.dropoff.longitude,
              address: pendingRideRequest.dropoff.address
            },
            distance: pendingRideRequest.distance,
            estimatedEarnings: pendingRideRequest.estimatedPrice,
            estimatedDuration: 0,
            vehicleType: pendingRideRequest.vehicleCategory,
            createdAt: new Date().toISOString()
          }}
          onAccept={async (rideId) => {
            if (!driver || isAccepting) return;
            setIsAccepting(true);
            const snapshot = pendingRideRequest; // capturer avant setState async

            try {
              console.log('✅ Acceptation course:', rideId);

              const res = await fetch(
                `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/accept`,
                {
                  method: 'POST',
                  headers: { 'Authorization': `Bearer ${publicAnonKey}`, 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    rideId,
                    driverId: driver.id,
                    driverName: driver.full_name || driver.name || 'Conducteur',
                    driverPhone: driver.phone,
                    driverVehicle: driver.vehicle
                      ? `${driver.vehicle.color || ''} ${driver.vehicle.make || ''} ${driver.vehicle.model || ''} (${driver.vehicle.plate || ''})`.trim()
                      : '',
                    driverRating: driver.rating || 5.0
                  })
                }
              );

              const data = await res.json();

              if (!data.success) {
                // ✅ Gestion spécifique du solde insuffisant
                if (data.error === "SOLDE_INSUFFISANT" || res.status === 403) {
                  console.error('💰 Solde insuffisant:', data);

                  // Message d'alerte détaillé
                  toast.error(
                    data.message || `Solde insuffisant ! Votre solde: ${data.balance?.toLocaleString()} CDF. Prix: ${data.ridePrice?.toLocaleString()} CDF. Rechargez ${data.required?.toLocaleString()} CDF minimum.`,
                    { duration: 8000 }
                  );

                  // ✅ Mettre le conducteur hors ligne localement
                  setIsOnline(false);

                  // ✅ Afficher un message d'information supplémentaire
                  setTimeout(() => {
                    toast.warning('Vous avez été mis hors ligne automatiquement. Rechargez votre crédit pour continuer.', {
                      duration: 6000
                    });
                  }, 1000);

                  setPendingRideRequest(null);
                  stopAllNotifications();
                  return;
                }

                // Autres erreurs (catégorie incompatible, course déjà en cours, ...)
                toast.error(
                  data.message || data.error || 'Erreur lors de l\'acceptation de la course',
                  { duration: 7000 }
                );
                setPendingRideRequest(null);
                stopAllNotifications();
                return;
              }

              const rideData = data.ride;

              // ──── Construire le currentRide pour le state global ────
              // Normaliser pickup / destination (le backend peut stocker sous plusieurs formes)
              const pickupLat = parseFloat(
                rideData.pickupLat ?? rideData.pickup?.coordinates?.lat ?? rideData.pickup?.lat ?? snapshot?.pickup.latitude ?? -4.3276
              );
              const pickupLng = parseFloat(
                rideData.pickupLng ?? rideData.pickup?.coordinates?.lng ?? rideData.pickup?.lng ?? snapshot?.pickup.longitude ?? 15.3136
              );
              const pickupAddress =
                rideData.pickupName ?? rideData.pickup?.name ?? rideData.pickup?.address ?? rideData.pickupAddress ?? snapshot?.pickup.address ?? 'Point de départ';

              const destLat = parseFloat(
                rideData.destinationLat ?? rideData.destination?.coordinates?.lat ?? rideData.destination?.lat ?? snapshot?.dropoff.latitude ?? -4.3276
              );
              const destLng = parseFloat(
                rideData.destinationLng ?? rideData.destination?.coordinates?.lng ?? rideData.destination?.lng ?? snapshot?.dropoff.longitude ?? 15.3136
              );
              const destAddress =
                rideData.destinationName ?? rideData.destination?.name ?? rideData.destination?.address ?? rideData.destinationAddress ?? snapshot?.dropoff.address ?? 'Destination';

              const currentRide = {
                id: rideId,
                passengerId: rideData.passengerId ?? snapshot?.passengerId ?? '',
                driverId: driver.id,
                pickup: { lat: pickupLat, lng: pickupLng, address: pickupAddress },
                destination: { lat: destLat, lng: destLng, address: destAddress },
                status: 'accepted' as const,
                estimatedPrice: rideData.estimatedPrice ?? snapshot?.estimatedPrice ?? 0,
                estimatedDuration: rideData.duration ?? 0,
                vehicleType: (rideData.vehicleCategory ?? snapshot?.vehicleCategory ?? 'smart_standard') as any,
                passengerName: rideData.passengerName ?? snapshot?.passengerName ?? 'Passager',
                passengerPhone: rideData.passengerPhone ?? snapshot?.passengerPhone ?? '',
                confirmationCode: rideData.confirmationCode ?? '',
                createdAt: new Date(rideData.createdAt ?? Date.now()),
                distance: rideData.distance ?? snapshot?.distance ?? 0,
              };

              // Sauvegarder dans le state global
              setCurrentRide(currentRide as any);

              // Fermer la notification
              setPendingRideRequest(null);
              stopAllNotifications();

              toast.success('Course acceptée ! En route vers le passager 🚗');
              if (data.commissionHold > 0) {
                toast.info(
                  `Commission provisionnée : ${Number(data.commissionHold).toLocaleString('fr-FR')} CDF — restituée si annulation avant démarrage.`,
                  { duration: 6000 }
                );
              }

              // Naviguer vers l'écran de navigation
              setCurrentScreen('driver-navigation');

            } catch (err) {
              console.error('❌ Erreur acceptation course:', err);
              toast.error('Erreur réseau lors de l\'acceptation');
              setPendingRideRequest(null);
              stopAllNotifications();
            } finally {
              setIsAccepting(false);
            }
          }}
          onDecline={(rideId) => {
            // Appeler le backend pour passer au driver suivant
            fetch(
              `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/decline`,
              {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${publicAnonKey}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ rideId, driverId: driver?.id })
              }
            ).catch(e => console.error('Erreur decline:', e));

            setPendingRideRequest(null);
            stopAllNotifications();
          }}
          timeoutSeconds={30}
        />
      )}

      {/* Son de notification : joué par RideNotification (source unique) */}
    </div>
  );
}

export default DriverDashboardNew;