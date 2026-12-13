import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from '../../lib/motion';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { useAppState } from '../../hooks/useAppState';
import { useTranslation } from '../../hooks/useTranslation';
import { convertUSDtoCDF, convertCDFtoUSD, getExchangeRate, calculateRideMeterCost } from '../../lib/pricing';

// ─── Icônes SVG inline ────────────────────────────────────────
const MapPin = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
  </svg>
);
const Clock = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
  </svg>
);
const DollarSign = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
  </svg>
);
const User = ({ className = "w-10 h-10" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
  </svg>
);
const Phone = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
  </svg>
);
const Share2 = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
  </svg>
);
const X = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
  </svg>
);
const Zap = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
  </svg>
);
const Timer = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
  </svg>
);

import { RatingDialog } from './RatingDialog';
import { IncidentModal } from '../IncidentModal';import { MapView } from '../MapView';
import { useRoutePlan } from '../../hooks/useRoutePlan';
import { projectId, publicAnonKey } from '../../utils/supabase/info';
import { toast } from '../../lib/toast';

declare global {
  interface Window { L: any; }
}

const FREE_WAITING_TIME = 3 * 60; // 3 minutes en secondes (gratuites après arrivée conducteur)

function getTimeOfDay(): 'jour' | 'nuit' {
  const hour = new Date().getHours();
  return (hour >= 6 && hour <= 20) ? 'jour' : 'nuit';
}

/** Coordonnées d'un point de course, quel que soit le format stocké. */
function normalizeRidePoint(source?: any): { lat: number; lng: number; address?: string } | null {
  if (!source) return null;
  const lat = Number(source.lat ?? source.coordinates?.lat ?? source.latitude);
  const lng = Number(source.lng ?? source.coordinates?.lng ?? source.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
  return { lat, lng, address: source.address || source.name || source.coordinates?.address };
}

export function RideInProgressScreen() {
  const { state, setCurrentScreen, updateRide } = useAppState();
  const { t } = useTranslation();
  const currentRide = state.currentRide;

  // 💰 Réservation : le prix est fixé à la commande et 50 % ont déjà été versés.
  // L'écran doit donc afficher le RESTE à payer, pas le compteur horaire.
  const scheduledTotal   = Number((currentRide as any)?.scheduledTotalPrice) || 0;
  const scheduledDeposit = Number((currentRide as any)?.scheduledDepositPaid) || 0;
  const isReservedRide   = scheduledTotal > 0;
  const remainingToPay   = isReservedRide ? Math.max(0, scheduledTotal - scheduledDeposit) : 0;
  const displayCost      = (fallback: number) => (isReservedRide ? remainingToPay : (fallback || 0));

  const [elapsedTime, setElapsedTime] = useState(0);
  const [currentCost, setCurrentCost] = useState(0);
  const [currentCostUSD, setCurrentCostUSD] = useState(0);
  const [showRatingDialog, setShowRatingDialog] = useState(false);
  const [showIncidentModal, setShowIncidentModal] = useState(false);
  const [rideCompleted, setRideCompleted] = useState(false);
  const [closingPassengerRide, setClosingPassengerRide] = useState(false);
  const [timeOfDay, setTimeOfDay] = useState<'jour' | 'nuit'>(getTimeOfDay());

  // États pour le compteur de facturation synchronisé
  const [billingActive, setBillingActive] = useState(false);
  const [billingElapsedTime, setBillingElapsedTime] = useState(0);
  const [showBillingNotification, setShowBillingNotification] = useState(false);

  // État pour tracker les notifications envoyées
  const [notificationsSent, setNotificationsSent] = useState({
    rideStarted: false,
    billingStarted: false,
    rideCompleted: false
  });

  // ⏱️ Télécommande compteur SmartCabb (pause/reprise/arrêt) — lue via le polling
  const meterState = (currentRide as any)?.meter?.state as string | undefined;
  const meterReason = (currentRide as any)?.meter?.log?.slice(-1)[0]?.reason as string | undefined;
  const [seenMeterState, setSeenMeterState] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!meterState || meterState === seenMeterState) return;
    setSeenMeterState(meterState);
    if (meterState === 'paused') toast.warning(`⏸️ Chronomètre suspendu par SmartCabb${meterReason ? ` (${meterReason})` : ''} — temps gelé, non facturé`);
    if (meterState === 'running' && seenMeterState === 'paused') toast.success('▶️ Chronomètre repris');
    if (meterState === 'stopped') toast.info('⏹️ Chronomètre arrêté par SmartCabb');
  }, [meterState]);

  // Position réelle du conducteur. `null` tant que le backend n'a pas envoyé
  // de coordonnées : mieux vaut ne rien afficher qu'une fausse voiture au
  // point de prise en charge.
  const [driverLocation, setDriverLocation] = useState<{
    lat: number;
    lng: number;
  } | null>(null);

  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);

  // 🛣️ Itinéraire TEMPS RÉEL + alternatives (OSRM), comme Uber/Yango :
  //   - conducteur en route → itinéraire vers le point de prise en charge ;
  //   - course commencée   → itinéraire vers la destination.
  const inTrip = currentRide?.status === 'in_progress' || billingActive;
  const pickupPoint = normalizeRidePoint(currentRide?.pickup);
  const destinationPoint = normalizeRidePoint(currentRide?.destination);
  const routeTarget = inTrip ? destinationPoint : pickupPoint;
  const {
    routes: routeOptions,
    selectedId: selectedRouteId,
    setSelectedId: setSelectedRouteId,
  } = useRoutePlan(driverLocation, routeTarget);
  const mapRoutes = routeOptions.map((route) => ({
    id: route.id,
    path: route.path,
    active: route.id === selectedRouteId,
  }));

  // ─── POLLING EN TEMPS RÉEL ────────────────────────────────────
  useEffect(() => {
    if (!currentRide?.id) return;

    console.log('🔄 Démarrage du polling pour la course:', currentRide.id);

    const pollRideStatus = async () => {
      try {
        const response = await fetch(
          `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/${currentRide.id}`,
          {
            method: 'GET',
            headers: {
              'Authorization': `Bearer ${publicAnonKey}`,
              'Content-Type': 'application/json'
            }
          }
        );

        if (!response.ok) {
          console.error('❌ Erreur polling:', response.status);
          return;
        }

        const json = await response.json();
        const updatedRide = json.ride || json;

        console.log('📥 Mise à jour reçue:', {
          status: updatedRide?.status,
          billingStartTime: updatedRide?.billingStartTime,
          billingElapsedTime: updatedRide?.billingElapsedTime
        });

        if (updatedRide && updatedRide.id) {
          updateRide(updatedRide.id, updatedRide);
        }

        // ✅ SUIVI TEMPS RÉEL — position réelle du chauffeur (via GET /rides/:id enrichi)
        const realLat = Number(updatedRide?.driverLocation?.lat);
        const realLng = Number(updatedRide?.driverLocation?.lng);
        if (Number.isFinite(realLat) && Number.isFinite(realLng)) {
          setDriverLocation({ lat: realLat, lng: realLng });
        }

        if (updatedRide?.billingElapsedTime !== undefined && updatedRide.billingElapsedTime > 0) {
          setBillingElapsedTime(updatedRide.billingElapsedTime);
          if (!billingActive) setBillingActive(true);
        }

        if (updatedRide?.status === 'completed' && !rideCompleted) {
          console.log('🏁 Course terminée détectée via polling direct');
          setRideCompleted(true);
          if (updatedRide.billingElapsedTime !== undefined) {
            setBillingElapsedTime(updatedRide.billingElapsedTime);
          }
          const finalAmount = updatedRide.finalPrice || updatedRide.totalPrice || updatedRide.actualPrice || updatedRide.estimatedPrice || 0;
          // ✅ TRADUIT
          toast.success(`🏁 ${t('ride_in_progress')} !`, {
            description: `${t('price')}: ${finalAmount.toLocaleString()} ${t('cdf')}`,
            duration: 5000
          });
          setTimeout(() => { setCurrentScreen('payment'); }, 2000);
        }

      } catch (error) {
        console.error('❌ Erreur lors du polling:', error);
      }
    };

    const interval = setInterval(pollRideStatus, 3000);
    pollRideStatus();
    return () => {
      console.log('🛑 Arrêt du polling');
      clearInterval(interval);
    };
  }, [currentRide?.id]);

  // ─── Mise à jour heure du jour ────────────────────────────────
  useEffect(() => {
    const interval = setInterval(() => {
      setTimeOfDay(getTimeOfDay());
    }, 60000);
    return () => clearInterval(interval);
  }, []);

  // ─── SYNCHRONISATION COMPTEUR DE FACTURATION ─────────────────
  useEffect(() => {
    if (!currentRide || currentRide.status !== 'in_progress' || rideCompleted) return;

    if (currentRide.billingStartTime && !billingActive) {
      console.log('💰 Facturation activée par le conducteur !');
      setBillingActive(true);
      setShowBillingNotification(true);
      // ✅ TRADUIT
      toast.warning(`⚡ ${t('billing_started')} !`, {
        description: t('waiting_time'),
        duration: 7000
      });
      setTimeout(() => { setShowBillingNotification(false); }, 5000);
    }

    if (currentRide.billingStartTime && billingActive) {
      const startTime = currentRide.billingStartTime;
      const interval = setInterval(() => {
        const elapsed = Math.floor((Date.now() - startTime) / 1000);
        setBillingElapsedTime(elapsed);
      }, 1000);
      return () => clearInterval(interval);
    }
  }, [currentRide?.billingStartTime, currentRide?.billingElapsedTime, currentRide?.status, billingActive, rideCompleted]);

  // ─── DÉTECTION ARRIVÉE CONDUCTEUR ─────────────────────────
  useEffect(() => {
    if (!currentRide || rideCompleted) return;
    if (currentRide.driverArrivedAt && !billingActive && elapsedTime === 0) {
      console.log('🚗 Conducteur arrivé au point de prise en charge !');
      toast.success('🚗 Conducteur arrivé !', {
        description: 'Le conducteur est arrivé. Vous avez 3 minutes gratuites.',
        duration: 6000
      });
    }
  }, [currentRide?.driverArrivedAt, billingActive, elapsedTime, rideCompleted]);

  // ─── DÉTECTION CLÔTURE DE COURSE ─────────────────────────────
  useEffect(() => {
    if (!currentRide) return;

    if (currentRide.status === 'completed' && !rideCompleted) {
      console.log('🏁 Course clôturée par le conducteur !');
      setRideCompleted(true);

      if (currentRide.billingElapsedTime !== undefined) {
        setBillingElapsedTime(currentRide.billingElapsedTime);
      }

      const finalBillingTime = currentRide.billingElapsedTime !== undefined
        ? currentRide.billingElapsedTime
        : billingElapsedTime;

      const minutes = Math.floor(finalBillingTime / 60);
      const seconds = finalBillingTime % 60;
      const timeStr = minutes > 0 ? `${minutes}min ${seconds}s` : `${seconds}s`;
      const finalAmount = currentRide.finalPrice || currentRide.totalPrice || currentRide.estimatedPrice || 0;

      // ✅ TRADUIT
      toast.success(`🏁 ${t('ride_in_progress')} !`, {
        description: `${t('waiting_time')}: ${timeStr}. ${t('price')}: ${finalAmount.toLocaleString()} ${t('cdf')}`,
        duration: 8000
      });

      setTimeout(() => {
        console.log('🔄 Redirection vers écran de paiement...');
        setCurrentScreen('payment');
      }, 2000);
    }
  }, [currentRide?.status, currentRide?.billingElapsedTime, rideCompleted, setCurrentScreen]);

  // ─── CHRONOMÈTRE GÉNÉRAL ─────────────────────────────────────
  useEffect(() => {
    if (!currentRide || currentRide.status !== 'in_progress' || rideCompleted) return;

    if (!notificationsSent.rideStarted) {
      // ✅ TRADUIT
      toast.success(`${t('ride_in_progress')} !`, {
        description: t('billing_started'),
        duration: 5000
      });
      setNotificationsSent(prev => ({ ...prev, rideStarted: true }));
    }

    const startTime = currentRide.driverArrivedAt
      ? new Date(currentRide.driverArrivedAt).getTime()
      : currentRide.startedAt
        ? new Date(currentRide.startedAt).getTime()
        : Date.now();

    const interval = setInterval(() => {
      const now = Date.now();
      const elapsed = Math.floor((now - startTime) / 1000);
      setElapsedTime(elapsed);

      const { costCDF, costUSD } = calculateRealTimeCost(elapsed);
      setCurrentCost(costCDF);
      setCurrentCostUSD(costUSD);

      if (elapsed >= FREE_WAITING_TIME && !notificationsSent.billingStarted && !billingActive) {
        // ✅ TRADUIT
        toast.warning(t('billing_started'), {
          description: t('waiting_time'),
          duration: 6000
        });
        setNotificationsSent(prev => ({ ...prev, billingStarted: true }));
        setBillingActive(true);

        fetch(
          `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/activate-billing`,
          {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${publicAnonKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ rideId: currentRide.id, waitingTimeFrozen: elapsed })
          }
        ).then(res => {
          if (res.ok) console.log('✅ Compteur de facturation activé automatiquement');
        }).catch(err => console.error('❌ Erreur activation chrono auto:', err));
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [currentRide, timeOfDay, billingActive, rideCompleted]);

  // ─── CALCUL FACTURATION TEMPS RÉEL ─────────────────────────
  const calculateBillingCost = (totalSeconds: number): { costCDF: number; costUSD: number } => {
    if (totalSeconds <= 0) return { costCDF: 0, costUSD: 0 };
    const costCDF = calculateRideMeterCost(currentRide, totalSeconds);
    return {
      costCDF: costCDF || 0,
      costUSD: parseFloat(((costCDF || 0) / (getExchangeRate() || 2500)).toFixed(2))
    };
  };

  const calculateRealTimeCost = (totalSeconds: number): { costCDF: number; costUSD: number } => {
    if (!currentRide || totalSeconds <= 0) return { costCDF: 0, costUSD: 0 };
    // Heures pleines + zones, cohérent avec l'estimation et le prix final
    return calculateBillingCost(totalSeconds);
  };

  // ─── ÉCRANS D'ERREUR ─────────────────────────────────────────
  if (!currentRide) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Card className="p-6">
          {/* ✅ TRADUIT */}
          <p>{t('error')}</p>
        </Card>
      </div>
    );
  }

  if (!currentRide.pickup || !currentRide.destination) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Card className="p-6">
          {/* ✅ TRADUIT */}
          <p>{t('error')}</p>
        </Card>
      </div>
    );
  }

  // ─── FORMATAGE TEMPS ─────────────────────────────────────────
  const formatTime = (seconds: number): string => {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    if (hrs > 0) return `${hrs}h ${mins}min ${secs}s`;
    return `${mins}min ${secs}s`;
  };

  const handleShareRide = async () => {
    const firstName = state.currentUser?.name?.split(' ')[0] || 'Je';
    const price = (currentCost || currentRide.estimatedPrice || 0).toLocaleString();
    const trackUrl = `https://smartcabb.com/track/${currentRide.id}`;
    const appUrl = 'https://play.google.com/store/apps/details?id=com.smartcabb.app';
    const driverLine = currentRide.driverName ? `\nChauffeur : ${currentRide.driverName}` : '';
    const shareText =
      `Détails de ma course SmartCabb\n` +
      `${firstName} voyage de ${currentRide.pickup.address} vers ${currentRide.destination.address} (${price} CDF)${driverLine}\n` +
      `\nSuivez ma course en direct :\n${trackUrl}\n` +
      `Télécharger SmartCabb : ${appUrl}`;
    const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
    window.open(whatsappUrl, '_blank');
    toast.success('WhatsApp ouvert, le message est prêt à envoyer');
  };

  // ─── ANNULATION : SUPPRIMÉE ──────────────────────────────────
  // 🚦 Une course déjà commencée ne peut plus être annulée (ni par le passager,
  // ni par le chauffeur). Le bouton a été retiré de l'écran ; le backend refuse
  // aussi toute demande d'annulation sur une course `in_progress`.

  // 🚑 Filet de sécurité : si le chauffeur/admin a clôturé la course mais que
  // l'écran ne reçoit pas le statut (réseau, ancien bundle), le passager peut
  // confirmer lui-même la fin. Le backend calcule le montant (jamais le client).
  const canPassengerClose = currentRide.status === 'in_progress'
    && !rideCompleted
    && (meterState === 'stopped' || elapsedTime >= 2 * 3600);

  const handlePassengerClose = async () => {
    if (!currentRide?.id || closingPassengerRide) return;
    if (!window.confirm(
      'Confirmer que la course est terminée ?\n\nLe chauffeur et l’admin seront libérés, et vous passerez au paiement.',
    )) return;

    setClosingPassengerRide(true);
    try {
      const response = await fetch(
        `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/complete`,
        {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${publicAnonKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rideId: currentRide.id,
            passengerId: state.currentUser?.id,
          }),
        },
      );
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) {
        throw new Error(data?.error || `Erreur ${response.status}`);
      }
      setRideCompleted(true);
      if (updateRide) updateRide(currentRide.id, data.ride || { status: 'completed' });
      toast.success('Course clôturée — passage au paiement');
      setCurrentScreen('payment');
    } catch (error) {
      console.error('❌ Clôture passager:', error);
      toast.error(error instanceof Error ? error.message : 'Impossible de clôturer la course');
    } finally {
      setClosingPassengerRide(false);
    }
  };

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-gray-900 relative overflow-hidden">

      {/* 🗺️ CARTE EN PLEIN ÉCRAN */}
      <div className="absolute inset-0 z-0">
        <MapView
          // 🗺️ Carte intérimaire OpenStreetMap (sans clé/billing Google) :
          // elle s'affichait noire sur iPhone tant que Google Maps n'est pas activé.
          provider="osm"
          routes={mapRoutes}
          center={driverLocation || pickupPoint || undefined}
          vehicleLocation={driverLocation || undefined}
          zoom={14}
          className="w-full h-full"
          showUserLocation={false}
          enableGeolocation={false}
          showRoute={!!(pickupPoint && destinationPoint)}
          // ✅ FIX COÛT — routeStart = départ FIXE (pickup), pas driverLocation qui change toutes les 2s
          routeStart={pickupPoint ? { ...pickupPoint, address: pickupPoint.address || currentRide.pickup.address } : undefined}
          routeEnd={destinationPoint ? { ...destinationPoint, address: destinationPoint.address || currentRide.destination.address } : undefined}
          enableZoomControls={true}
        />
      </div>

      {/* 📱 HEADER TRANSPARENT — ✅ TRADUIT */}
      <div className="absolute top-0 left-0 right-0 z-30 pt-safe">
        <div className="bg-gradient-to-b from-black/60 to-transparent backdrop-blur-sm">
          <div className="p-3">
            <div className="flex items-center justify-between">
              <div className="flex-1">
                {/* ✅ TRADUIT : "Course en cours" */}
                <h1 className="text-lg font-bold text-white drop-shadow-lg">{t('ride_in_progress')}</h1>
                {/* ✅ TRADUIT : "Trajet vers votre destination" */}
                <p className="text-xs text-white/90 drop-shadow-md">{t('driver_on_way')}</p>
                {!driverLocation && (
                  <p className="text-[11px] text-white/80 drop-shadow-md mt-1">
                    📡 Position du chauffeur en cours de réception…
                  </p>
                )}
              </div>
              <div className="flex items-center space-x-2">
                {/* 🚦 Plus de bouton d'annulation : une course commencée ne s'annule pas */}

                {/* Bouton partage */}
                <button
                  onClick={handleShareRide}
                  className="p-2.5 bg-white/90 backdrop-blur-md rounded-full shadow-xl hover:bg-white transition-all active:scale-95"
                >
                  <Share2 className="w-4 h-4 text-primary" />
                </button>

                {/* Bouton appel WhatsApp */}
                <button
                  onClick={() => {
                    if (currentRide.driverPhone) {
                      const phoneNumber = currentRide.driverPhone.replace(/[^0-9]/g, '');
                      const whatsappUrl = `https://wa.me/${phoneNumber}?text=${encodeURIComponent('Bonjour, je suis votre passager SmartCabb 🚗')}`;
                      window.open(whatsappUrl, '_blank');
                    } else {
                      // ✅ TRADUIT
                      toast.info(t('error'));
                    }
                  }}
                  className="p-2.5 bg-green-500/90 backdrop-blur-md rounded-full shadow-xl hover:bg-green-600 transition-all active:scale-95"
                  title={t('contact_driver')}
                >
                  <Phone className="w-4 h-4 text-white" />
                </button>

                {/* Bouton incident */}
                <button
                  onClick={() => setShowIncidentModal(true)}
                  className="p-2.5 bg-orange-500/90 backdrop-blur-md rounded-full shadow-xl hover:bg-orange-600 transition-all active:scale-95"
                  title="Signaler un incident"
                >
                  <span className="text-base leading-none">⚠️</span>
                </button>
              </div>

              {/* ⏱️ Bannière télécommande SmartCabb */}
              {(meterState === 'paused' || meterState === 'stopped') && (
                <div className={`mt-2 px-3 py-2 rounded-xl text-xs font-semibold text-center backdrop-blur-md shadow-xl ${
                  meterState === 'paused' ? 'bg-orange-500/90 text-white' : 'bg-red-500/90 text-white'
                }`}>
                  {meterState === 'paused'
                    ? `⏸️ Chronomètre suspendu${meterReason ? ` (${meterReason})` : ''} — non facturé`
                    : '⏹️ Chronomètre arrêté par SmartCabb'}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 🔔 NOTIFICATION FACTURATION ACTIVÉE — ✅ TRADUIT */}
      <AnimatePresence>
        {showBillingNotification && (
          <motion.div
            initial={{ opacity: 0, y: -50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -50 }}
            className="absolute top-24 left-4 right-4 z-50"
          >
            <div className="bg-gradient-to-r from-orange-500 to-red-500 text-white p-4 rounded-2xl shadow-2xl backdrop-blur-xl">
              <div className="flex items-center space-x-3">
                <div className="w-12 h-12 bg-white/20 rounded-full flex items-center justify-center animate-pulse">
                  <Zap className="w-6 h-6" />
                </div>
                <div className="flex-1">
                  {/* ✅ TRADUIT : "Facturation activée !" */}
                  <h3 className="font-bold text-lg">⚡ {t('billing_started')} !</h3>
                  {/* ✅ TRADUIT */}
                  <p className="text-sm text-white/90">{t('waiting_time')}</p>
                </div>
                <button
                  onClick={() => setShowBillingNotification(false)}
                  className="p-1 hover:bg-white/20 rounded-full transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 💰 COMPTEUR DE COURSE EN BAS — ✅ TRADUIT */}
      <div className="absolute bottom-0 left-0 right-0 z-40">
        <div className="bg-gradient-to-t from-black/80 to-transparent backdrop-blur-xl">
          <div className="p-4 pb-safe-bar space-y-3">

            {/* 🛣️ Itinéraires proposés (recommandé + alternatives) */}
            {routeOptions.length > 1 && (
              <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
                {routeOptions.map((route, index) => {
                  const active = route.id === selectedRouteId;
                  return (
                    <button
                      key={route.id}
                      onClick={() => setSelectedRouteId(route.id)}
                      className={`flex-shrink-0 rounded-2xl px-3 py-2 text-left border transition-colors ${
                        active
                          ? 'bg-white text-gray-900 border-white shadow-lg'
                          : 'bg-black/40 text-white border-white/25 backdrop-blur'
                      }`}
                    >
                      <div className={`text-[10px] font-semibold uppercase tracking-wide ${active ? 'text-gray-500' : 'text-white/60'}`}>
                        {index === 0 ? 'Recommandé' : `Alternative ${index}`}
                      </div>
                      <div className="text-sm font-bold whitespace-nowrap">
                        {route.durationMin} min · {route.distanceKm.toFixed(1)} km
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Zone facturation active */}
            {billingActive && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="space-y-3"
              >
                {/* Temps d'attente gelé (gratuit) */}
                {currentRide.waitingTimeFrozen !== undefined && currentRide.waitingTimeFrozen > 0 && (
                  <div className="bg-gradient-to-r from-gray-600 to-gray-700 rounded-2xl p-4 shadow-2xl">
                    <div className="flex items-center justify-between text-white">
                      <div className="flex items-center space-x-3">
                        <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center">
                          <Clock className="w-5 h-5" />
                        </div>
                        <div>
                          {/* ✅ TRADUIT : "Temps d'attente (gratuit)" */}
                          <p className="text-xs text-white/80">{t('waiting_time')}</p>
                          <p className="text-2xl font-bold font-mono">{formatTime(currentRide.waitingTimeFrozen)}</p>
                        </div>
                      </div>
                      <div className="text-right">
                        {/* ✅ TRADUIT */}
                        <p className="text-xs text-white/80">{t('price')}</p>
                        <p className="text-xl font-bold">+0 {t('cdf')}</p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Facturation réelle */}
                <div className="bg-gradient-to-r from-blue-500 to-blue-600 rounded-2xl p-4 shadow-2xl">
                  <div className="flex items-center justify-between text-white">
                    <div className="flex items-center space-x-3">
                      <div className="w-10 h-10 bg-white/20 rounded-full flex items-center justify-center animate-pulse">
                        <Timer className="w-5 h-5" />
                      </div>
                      <div>
                        {/* ✅ TRADUIT : "Facturation active" */}
                        <p className="text-xs text-white/80">{t('billing_started')}</p>
                        <p className="text-2xl font-bold font-mono">{formatTime(billingElapsedTime)}</p>
                      </div>
                    </div>
                    <div className="text-right">
                      {/* ✅ TRADUIT */}
                      <p className="text-xs text-white/80">{isReservedRide ? 'Reste à payer' : t('price')}</p>
                      <p className="text-xl font-bold">
                        {displayCost(calculateBillingCost(billingElapsedTime).costCDF || currentRide.estimatedPrice).toLocaleString()} {t('cdf')}
                      </p>
                      {isReservedRide && (
                        <p className="text-[11px] text-white/80">
                          Acompte {scheduledDeposit.toLocaleString()} CDF déjà versé
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </motion.div>
            )}

            {/* Panneau principal (avant facturation) */}
            {!billingActive && (
              <div className="bg-white/95 backdrop-blur-xl rounded-2xl shadow-2xl overflow-hidden">
                {/* Temps et coût */}
                <div className="p-4 bg-gradient-to-br from-primary to-blue-600 text-white">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-3">
                      <div className="w-12 h-12 bg-white/20 rounded-full flex items-center justify-center">
                        <Clock className="w-6 h-6" />
                      </div>
                      <div>
                        {/* ✅ TRADUIT : "Temps écoulé" */}
                        <p className="text-xs text-white/80">{t('waiting_time')}</p>
                        <p className="text-2xl font-bold font-mono">{formatTime(elapsedTime)}</p>
                      </div>
                    </div>
                    <div className="text-right">
                      {/* ✅ TRADUIT */}
                      <p className="text-xs text-white/80">{isReservedRide ? 'Reste à payer' : t('price')}</p>
                      <p className="text-3xl font-bold">
                      {displayCost(currentCost || currentRide.estimatedPrice).toLocaleString()} {t('cdf')}
                      </p>
                      <p className="text-xs text-white/70">
                        ≈ {(displayCost(currentCost || currentRide.estimatedPrice) / (getExchangeRate() || 2500)).toFixed(2)} USD
                      </p>
                      {isReservedRide && (
                        <p className="text-[11px] text-white/80 mt-0.5">
                          Total {scheduledTotal.toLocaleString()} CDF · acompte {scheduledDeposit.toLocaleString()} CDF versé
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Barre de progression 10 min gratuites */}
                  {elapsedTime < FREE_WAITING_TIME && (
                    <div className="mt-3">
                      <div className="flex justify-between text-xs text-white/80 mb-1">
                        {/* ✅ TRADUIT */}
                        <span>{t('waiting_time')}</span>
                        <span>{Math.floor((FREE_WAITING_TIME - elapsedTime) / 60)} {t('min')} restantes</span>
                      </div>
                      <div className="w-full bg-white/20 rounded-full h-2">
                        <div
                          className="h-2 bg-green-400 rounded-full transition-all duration-1000"
                          style={{ width: `${Math.min((elapsedTime / FREE_WAITING_TIME) * 100, 100)}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Détails trajet */}
                <div className="p-4 space-y-3">
                  {/* Départ */}
                  <div className="flex items-start space-x-3">
                    <div className="w-8 h-8 bg-green-100 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5">
                      <MapPin className="w-4 h-4 text-green-600" />
                    </div>
                    <div className="flex-1 min-w-0">
                      {/* ✅ TRADUIT : "Départ" */}
                      <p className="text-xs text-gray-500">{t('pickup_location')}</p>
                      <p className="font-medium text-gray-900 truncate">{currentRide.pickup.address}</p>
                    </div>
                  </div>

                  {/* Séparateur */}
                  <div className="flex items-center space-x-3">
                    <div className="w-8 flex justify-center">
                      <div className="w-0.5 h-6 bg-gradient-to-b from-green-300 to-red-300" />
                    </div>
                  </div>

                  {/* Destination */}
                  <div className="flex items-start space-x-3">
                    <div className="w-8 h-8 bg-red-100 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5">
                      <MapPin className="w-4 h-4 text-red-600" />
                    </div>
                    <div className="flex-1 min-w-0">
                      {/* ✅ TRADUIT : "Destination" */}
                      <p className="text-xs text-gray-500">{t('destination')}</p>
                      <p className="font-medium text-gray-900 truncate">{currentRide.destination.address}</p>
                    </div>
                  </div>

                  {/* Conducteur */}
                  <div className="flex items-center justify-between pt-3 border-t border-gray-200">
                    <div className="flex items-center space-x-3">
                      <div className="w-10 h-10 bg-blue-100 rounded-full flex items-center justify-center">
                        <User className="w-5 h-5 text-blue-600" />
                      </div>
                      <div>
                        {/* ✅ TRADUIT : "Conducteur" */}
                        <p className="text-xs text-gray-500">{t('drivers')}</p>
                        <p className="font-semibold text-gray-900">{currentRide.driverName || 'Chauffeur'}</p>
                      </div>
                    </div>
                    <div className="flex items-center space-x-2">
                      <div className="px-3 py-1 bg-blue-100 rounded-full">
                        <p className="text-xs font-medium text-blue-700 capitalize">
                          {currentRide.vehicleType || currentRide.vehicleCategory || 'Standard'}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {canPassengerClose && (
              <div className="px-4 pb-4">
                <button
                  type="button"
                  onClick={handlePassengerClose}
                  disabled={closingPassengerRide}
                  className="w-full rounded-xl border border-red-300 bg-red-50 py-3 text-sm font-semibold text-red-700 disabled:opacity-60"
                >
                  {closingPassengerRide ? 'Clôture en cours…' : 'La course est terminée ? Clôturer'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Dialog d'évaluation */}
      {showRatingDialog && (
        <RatingDialog
          onClose={() => {
            setShowRatingDialog(false);
            setCurrentScreen('home');
          }}
        />
      )}

      {/* Modale incident */}
      {showIncidentModal && currentRide?.id && (
        <IncidentModal
          rideId={currentRide.id}
          reporterType="passenger"
          reporterId={state.currentUser?.id}
          onClose={() => setShowIncidentModal(false)}
        />
      )}
    </div>
  );
}
