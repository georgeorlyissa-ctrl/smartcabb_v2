/**
 * ⛔ Bandeau « commande de course suspendue ».
 *
 * Affiché sur les écrans passager et les pages publiques quand l'admin coupe
 * `rideOrderingEnabled`. Le texte principal vient de la configuration
 * (`rideOrderingMessage`) pour être modifiable sans redéploiement.
 */

import { AlertCircle, MessageCircle } from '../../lib/icons';
import { useLanguage } from '../../contexts/LanguageContext';

interface RideOrderingPausedNoticeProps {
  message?: string;
  compact?: boolean;
}

export function RideOrderingPausedNotice({
  message,
  compact = false,
}: RideOrderingPausedNoticeProps) {
  const { language } = useLanguage();
  const fr = language === 'fr';

  const text = message?.trim() || (fr
    ? "Le service de commande de courses n'est pas disponible pour le moment. Merci de réessayer plus tard."
    : 'Ride ordering is temporarily unavailable. Please try again later.');

  return (
    <div
      role="status"
      className={`rounded-2xl border border-amber-200 bg-amber-50 text-amber-950 ${compact ? 'p-3' : 'p-4'}`}
    >
      <div className="flex items-start gap-3">
        <div className={`flex-shrink-0 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center ${compact ? 'h-8 w-8' : 'h-9 w-9'}`}>
          <AlertCircle className={compact ? 'h-4 w-4' : 'h-5 w-5'} />
        </div>
        <div className="min-w-0 flex-1">
          <p className={`font-semibold ${compact ? 'text-xs' : 'text-sm'}`}>
            {fr ? 'Commande temporairement suspendue' : 'Ordering temporarily paused'}
          </p>
          <p className={`mt-0.5 text-amber-900 ${compact ? 'text-[11px] leading-snug' : 'text-xs leading-relaxed'}`}>
            {text}
          </p>
          <p className={`mt-1.5 text-amber-800 ${compact ? 'text-[11px]' : 'text-xs'}`}>
            {fr ? 'Réservez à l’avance ou contactez le support au ' : 'Book ahead or contact support at '}
            <a
              href="https://wa.me/243960624008"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold underline underline-offset-2"
            >
              <MessageCircle className="h-3 w-3" />
              +243 960 624 008
            </a>
            .
          </p>
        </div>
      </div>
    </div>
  );
}
