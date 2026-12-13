import { projectId, publicAnonKey } from '../../utils/supabase/info';
import { toast } from '../../lib/toast';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog';
import { LiveRideTracking } from '../LiveRideTracking';
import { useState, useEffect } from 'react';
import { useAppState } from '../../hooks/useAppState';
import { calculateRideMeterCost } from '../../lib/pricing';
import { Share2 } from '../../lib/icons';
import { SOSButton } from '../emergency/SOSButton';

export function LiveTrackingScreen() {
  const { state, setCurrentScreen, updateRide } = useAppState();
  const currentRide = state.currentRide;
  const [elapsedTime, setElapsedTime] = useState(0);
  const [currentCost, setCurrentCost] = useState(0);
  const [showShareDialog, setShowShareDialog] = useState(false);
  const [waitingForFinalData, setWaitingForFinalData] = useState(false); // 🆕 Indicateur d'attente
  const [closingRide, setClosingRide] = useState(false);

  // ⏱️ Chronomètre - CORRECTION : Utiliser billingStartTime au lieu de startedAt
  // Le chronomètre démarre UNIQUEMENT quand le driver désactive le temps d'attente
  // ✅ v518.53 - AVEC GESTION DES PAUSES
  useEffect(() => {
    const billingStart = currentRide?.billingStartTime;
    const isPaused = currentRide?.isPaused;
    const totalPauseDuration = currentRide?.totalPauseDuration || 0;
    
    if (!billingStart) {
      setElapsedTime(0);
      return;
    }

    // ⏸️ Si en pause, ne pas mettre à jour le timer
    if (isPaused) {
      console.log('⏸️ Chrono en pause côté passager');
      return;
    }

    const updateTimer = () => {
      const startTime = typeof billingStart === 'number' ? billingStart : new Date(billingStart).getTime();
      const now = Date.now();
      // Soustraire le temps total de pause
      const elapsed = Math.floor((now - startTime) / 1000) - totalPauseDuration;
      const safeElapsed = elapsed > 0 ? elapsed : 0;
      setElapsedTime(safeElapsed);
      setCurrentCost(calculateRideMeterCost(currentRide, safeElapsed));
    };

    updateTimer(); // Mise à jour immédiate
    const timer = setInterval(updateTimer, 1000); // Mise à jour chaque seconde

    return () => clearInterval(timer);
  }, [currentRide?.billingStartTime, currentRide?.isPaused, currentRide?.totalPauseDuration, currentRide?.vehicleCategory, currentRide?.vehicleType]);

  // Formater le temps en HH:MM:SS ou MM:SS
  const formatTime = (seconds: number): string => {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;

    if (hours > 0) {
      return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
    return `${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  // 🔗 Partager l'itinéraire
  const handleShareTrip = async () => {
    const shareText = `🚕 Je suis en course SmartCabb\n\n📍 Départ: ${state.pickup?.address || 'Position de départ'}\n📍 Arrivée: ${state.destination?.address || 'Destination'}\n👤 Conducteur: ${currentRide?.driverName || 'N/A'}\n🚗 Véhicule: ${currentRide?.vehicleType || 'N/A'}\n⏱️ Temps écoulé: ${formatTime(elapsedTime)}\n\nSuivez ma course en temps réel: https://smartcabb.com/track/${currentRide?.id}`;

    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Ma course SmartCabb',
          text: shareText
        });
        toast.success('Itinéraire partagé avec succès !');
      } catch (error) {
        if ((error as Error).name !== 'AbortError') {
          console.error('Erreur partage:', error);
        }
      }
    } else {
      // Fallback: Copier dans le presse-papiers
      try {
        await navigator.clipboard.writeText(shareText);
        toast.success('Informations copiées dans le presse-papiers !');
        setShowShareDialog(false);
      } catch (error) {
        console.error('Erreur copie:', error);
        toast.error('Impossible de copier les informations');
      }
    }
  };

  // 📡 Polling pour synchroniser billingStartTime depuis le backend
  useEffect(() => {
    if (!currentRide?.id) return;

    const checkRideStatus = async () => {
      try {
        const response = await fetch(
          `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/status/${currentRide.id}`,
          {
            headers: {
              'Authorization': `Bearer ${publicAnonKey}`,
              'Content-Type': 'application/json'
            }
          }
        );

        if (response.ok) {
          const data = await response.json();
          
          // 🆕 SYNCHRONISER billingStartTime depuis le backend
          if (data.ride && updateRide) {
            // Mise à jour locale avec les données du backend
            updateRide(currentRide.id, {
              billingStartTime: data.ride.billingStartTime,
              freeWaitingDisabled: data.ride.freeWaitingDisabled,
              billingElapsedTime: data.ride.billingElapsedTime
            });
          }
          
          if (data.ride?.status === 'completed') {
            console.log('✅ Course terminée par le conducteur ! Vérification des données...');
            
            // ✅ CORRECTION CRITIQUE : Attendre que duration soit disponible
            const backendDuration = data.ride.duration || data.ride.billingElapsedTime || 0;
            
            console.log('📊 Données finales de la course:', {
              duration: data.ride.duration,
              billingElapsedTime: data.ride.billingElapsedTime,
              finalPrice: data.ride.finalPrice,
              distance: data.ride.distance,
              status: data.ride.status
            });
            
            // ✅ Ne jamais bloquer indéfiniment si l'ancien backend n'a pas
            // enregistré `duration` : le backend remplit désormais la durée à
            // la clôture, mais on doit aussi débloquer les courses historiques.
            if (backendDuration === 0) {
              console.warn('⚠️ Duration absente — passage au paiement avec 0');
            }

            // ✅ On passe au paiement avec la durée disponible
            if (updateRide) {
              updateRide(currentRide.id, {
                status: 'completed',
                completedAt: data.ride.completedAt || new Date().toISOString(),
                finalPrice: data.ride.finalPrice || currentRide.estimatedPrice,
                duration: backendDuration,
                distance: data.ride.distance || currentRide.distance
              });
            }
            
            toast.success('Course terminée !', {
              description: `Durée : ${Math.floor(backendDuration / 60)}min ${backendDuration % 60}s`,
              duration: 3000
            });
            
            setCurrentScreen('payment');
          }
        }
      } catch (error) {
        console.debug('🔍 Vérification statut:', error instanceof Error ? error.message : 'erreur');
      }
    };

    const interval = setInterval(checkRideStatus, 3000);
    checkRideStatus();

    return () => clearInterval(interval);
  }, [currentRide?.id, setCurrentScreen, updateRide]);

  if (!currentRide) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center p-6">
        <div className="text-center">
          <p className="text-lg font-semibold text-gray-900 mb-4">Aucune course en cours</p>
          <button
            onClick={() => setCurrentScreen('map')}
            className="bg-blue-600 text-white px-6 py-2 rounded-lg"
          >
            Retour à la carte
          </button>
        </div>
      </div>
    );
  }

  const handleCloseRide = async () => {
    if (closingRide) return;
    if (!window.confirm('Confirmer que la course est terminée ? Vous passerez au paiement.')) return;
    setClosingRide(true);
    try {
      const response = await fetch(
        `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52/rides/complete`,
        {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${publicAnonKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ rideId: currentRide.id, passengerId: state.currentUser?.id }),
        },
      );
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) throw new Error(data?.error || `Erreur ${response.status}`);
      updateRide?.(currentRide.id, data.ride || { status: 'completed' });
      setCurrentScreen('payment');
    } catch (error) {
      console.error('❌ Clôture passager:', error);
      toast.error(error instanceof Error ? error.message : 'Impossible de clôturer la course');
    } finally {
      setClosingRide(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-100 flex flex-col">
      <div className="bg-white shadow-sm border-b border-gray-200 p-4 pt-safe">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Course en cours</h1>
            <p className="text-sm text-gray-600">
              {currentRide.driverName || 'Conducteur'} vous emmène à destination
            </p>
          </div>
          <div className="w-3 h-3 bg-green-500 rounded-full animate-pulse" />
        </div>
      </div>

      {/* 🗺️ CARTE - Nouveau composant unifié */}
      <div className="flex-1 relative">
        <LiveRideTracking
          mode="passenger"
          rideId={currentRide.id}
          pickup={state.pickup || { lat: -4.3276, lng: 15.3136, address: 'Kinshasa' }}
          destination={state.destination || { lat: -4.3276, lng: 15.3136, address: 'Kinshasa' }}
          driverId={currentRide.driverId}
          driverName={currentRide.driverName}
          driverPhone={currentRide.driverPhone}
          estimatedDuration={currentRide.estimatedDuration}
          estimatedPrice={currentRide.estimatedPrice}
        />
        
        {/* 🆕 Overlay d'attente des données finales */}
        {waitingForFinalData && (
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
            <div className="bg-white rounded-2xl shadow-2xl p-6 max-w-sm mx-4 text-center">
              <div className="w-16 h-16 border-4 border-green-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
              <h3 className="text-lg font-bold text-gray-900 mb-2">Course terminée !</h3>
              <p className="text-sm text-gray-600">
                Finalisation du calcul en cours...<br/>
                <span className="text-xs text-gray-500">Veuillez patienter quelques secondes</span>
              </p>
            </div>
          </div>
        )}
      </div>

      {/* 🎛️ CONTRÔLES ET INFOS - Toujours visibles en bas */}
      <div className="bg-white border-t border-gray-200 p-4 space-y-4">
        {/* Chronomètre de facturation - Affiche UNIQUEMENT si billingStartTime existe */}
        {currentRide.billingStartTime && (
          <div className="flex items-center justify-center mb-3">
            <div className="flex items-center gap-2 bg-orange-100 border-2 border-orange-500 px-4 py-2 rounded-full">
              {/* Clock icon inline */}
              <svg className="w-5 h-5 text-orange-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10"/>
                <polyline points="12 6 12 12 16 14"/>
              </svg>
              <span className="text-2xl font-bold text-orange-600 tabular-nums">
                {formatTime(elapsedTime)}
              </span>
            </div>
          </div>
        )}

        {/* Prix et Durée estimée */}
        <div className="grid grid-cols-2 gap-4 mb-4">
          <div className="text-center">
            <p className="text-xs text-gray-600 mb-1">Coût actuel</p>
            <p className="text-lg font-bold text-gray-900">
              {(currentCost || currentRide.estimatedPrice)?.toLocaleString()} CDF
            </p>
          </div>
          <div className="text-center">
            <p className="text-xs text-gray-600 mb-1">Durée estimée</p>
            <p className="text-lg font-bold text-gray-900">
              {currentRide.estimatedDuration || 15} min
            </p>
          </div>
        </div>

        {/* Boutons Partager et SOS - TOUJOURS VISIBLES */}
        <div className="grid grid-cols-2 gap-3">
          <Button
            onClick={() => setShowShareDialog(true)}
            className="bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 rounded-xl shadow-md transition-all"
          >
            {/* Share2 icon inline */}
            <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="18" cy="5" r="3"/>
              <circle cx="6" cy="12" r="3"/>
              <circle cx="18" cy="19" r="3"/>
              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/>
              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
            </svg>
            Partager
          </Button>
          <SOSButton
            role="passenger"
            userId={state.currentUser?.id}
            userName={state.currentUser?.name}
            userPhone={state.currentUser?.phone}
            rideId={currentRide.id}
            vehicleInfo={`${currentRide.vehicleType || 'Véhicule'} - ${currentRide.vehiclePlate || 'plaque N/A'}`}
            counterpartName={currentRide.driverName}
            counterpartPhone={currentRide.driverPhone}
            fallbackAddress={state.pickup?.address || currentRide.pickup?.address}
          />
        </div>

        {currentRide.status === 'in_progress' && (
          <button
            type="button"
            onClick={handleCloseRide}
            disabled={closingRide}
            className="mt-3 w-full rounded-xl border border-red-300 bg-red-50 py-2.5 text-xs font-semibold text-red-700 disabled:opacity-60"
          >
            {closingRide ? 'Clôture en cours…' : 'La course est terminée ? Clôturer'}
          </button>
        )}
      </div>

      {/* Dialog Partage */}
      <Dialog open={showShareDialog} onOpenChange={setShowShareDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Share2 className="w-5 h-5 text-blue-600" />
              Partager votre course
            </DialogTitle>
            <DialogDescription>
              Partagez votre itinéraire avec vos amis ou votre famille pour qu'ils puissent suivre votre course en temps réel.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-4">
            <div className="bg-gray-50 p-3 rounded-lg text-sm space-y-1">
              <p><strong>📍 Départ:</strong> {state.pickup?.address || 'Position de départ'}</p>
              <p><strong>📍 Arrivée:</strong> {state.destination?.address || 'Destination'}</p>
              <p><strong>👤 Conducteur:</strong> {currentRide?.driverName || 'N/A'}</p>
              <p><strong>⏱️ Temps:</strong> {formatTime(elapsedTime)}</p>
            </div>
            <Button
              onClick={handleShareTrip}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white py-3 rounded-lg font-semibold"
            >
              <Share2 className="w-4 h-4 mr-2" />
              Partager maintenant
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}