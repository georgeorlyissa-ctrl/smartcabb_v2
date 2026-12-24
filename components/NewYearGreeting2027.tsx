import { useEffect, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { useLocation } from '../lib/simple-router';

const STORAGE_KEY = 'smartcabb_newyear_2027_seen_v1';
const CAMPAIGN_START = new Date('2026-12-20T00:00:00').getTime();
const CAMPAIGN_END = new Date('2027-01-31T23:59:59').getTime();
const SHOW_ON_ROUTES = new Set([
  '/',
  '/services',
  '/drivers',
  '/commander',
  '/reserver',
  '/contact',
  '/about',
]);

/**
 * Message de vœux 2027 — affiché une fois par navigateur sur les pages vitrine.
 * N'apparaît pas dans l'application passager/chauffeur ni dans l'admin.
 */
export function NewYearGreeting2027() {
  const { language } = useLanguage();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const fr = language === 'fr';

  const close = () => {
    try {
      localStorage.setItem(STORAGE_KEY, '1');
    } catch (_) {}
    setOpen(false);
  };

  useEffect(() => {
    if (!SHOW_ON_ROUTES.has(pathname)) return;
    const now = Date.now();
    if (now < CAMPAIGN_START || now > CAMPAIGN_END) return;
    try {
      if (localStorage.getItem(STORAGE_KEY) === '1') return;
    } catch (_) {}
    const timer = window.setTimeout(() => setOpen(true), 450);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="ny27-overlay" role="presentation" onClick={close}>
      <div
        className="ny27-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ny27-title"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="ny27-close"
          onClick={close}
          aria-label={fr ? 'Fermer' : 'Close'}
        >
          ×
        </button>

        <span className="ny27-sparkle ny27-sparkle-1" aria-hidden="true">✦</span>
        <span className="ny27-sparkle ny27-sparkle-2" aria-hidden="true">✧</span>
        <span className="ny27-sparkle ny27-sparkle-3" aria-hidden="true">✦</span>
        <span className="ny27-sparkle ny27-sparkle-4" aria-hidden="true">✧</span>

        <div className="ny27-pill">
          {fr ? '✨ Vœux 2027 ✨' : '✨ New Year 2027 ✨'}
        </div>

        <div className="ny27-year" aria-hidden="true">2027</div>

        <h2 id="ny27-title" className="ny27-title">
          {fr ? 'Bonne année 2027 !' : 'Happy New Year 2027!'}
        </h2>

        <p className="ny27-message">
          {fr
            ? 'Toute l’équipe SmartCabb vous souhaite une année 2027 pleine de santé, de réussite et de trajets sereins.'
            : 'The entire SmartCabb team wishes you a 2027 filled with health, success, and smooth rides.'}
        </p>
        <p className="ny27-message ny27-message-strong">
          {fr
            ? 'Merci de votre confiance — profitez pleinement de chaque moment avec nous !'
            : 'Thank you for your trust — enjoy every moment with us!'}
        </p>

        <div className="ny27-route">
          🚕 {fr ? 'Que chaque route vous rapproche de vos rêves.' : 'May every road bring you closer to your dreams.'}
        </div>

        <button type="button" className="ny27-cta" onClick={close}>
          {fr ? 'Avec plaisir, continuer ✨' : 'With pleasure, continue ✨'}
        </button>

        <div className="ny27-footnote">
          {fr ? 'SmartCabb • Mobilité maligne, trajets sereins' : 'SmartCabb • Smarter mobility, smoother rides'}
        </div>
      </div>

      <style>{`
        .ny27-overlay {
          position: fixed; inset: 0; z-index: 9999;
          display: flex; align-items: center; justify-content: center;
          padding: 20px;
          background: rgba(3, 12, 24, 0.74);
          -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px);
          animation: ny27Fade .35s ease both;
        }
        .ny27-card {
          position: relative; width: 100%; max-width: 520px; max-height: 92vh;
          overflow-y: auto; overflow-x: hidden;
          padding: clamp(28px, 5vw, 44px) clamp(22px, 4vw, 40px) 30px;
          border-radius: 28px; text-align: center; color: #fff;
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
          background:
            radial-gradient(circle at 50% 0%, rgba(245, 196, 81, 0.30), transparent 56%),
            linear-gradient(145deg, #07182B 0%, #0B2E4F 55%, #0B3B73 100%);
          border: 1px solid rgba(245, 196, 81, 0.55);
          box-shadow: 0 30px 90px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.06);
          animation: ny27Pop .55s cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .ny27-card::-webkit-scrollbar { width: 5px; }
        .ny27-card::-webkit-scrollbar-thumb { background: rgba(245,196,81,.4); border-radius: 3px; }
        .ny27-close {
          position: absolute; top: 14px; right: 14px; width: 38px; height: 38px;
          border-radius: 50%; border: 1px solid rgba(255,255,255,0.18);
          background: rgba(255,255,255,0.08); color: #fff;
          font-size: 24px; line-height: 1; cursor: pointer;
          display: flex; align-items: center; justify-content: center;
          transition: background .2s, transform .2s;
        }
        .ny27-close:hover { background: rgba(255,255,255,0.18); transform: rotate(90deg); }
        .ny27-pill {
          display: inline-flex; align-items: center; justify-content: center;
          padding: 6px 14px; border-radius: 999px;
          border: 1px solid rgba(245, 196, 81, 0.42);
          background: rgba(245, 196, 81, 0.12);
          color: #FFE7A3; font-size: 11px; font-weight: 800;
          letter-spacing: 0.16em; text-transform: uppercase;
        }
        .ny27-year {
          margin: 10px 0 2px;
          font-size: clamp(66px, 15vw, 108px); font-weight: 900;
          line-height: 0.95; letter-spacing: 0.01em;
          background: linear-gradient(180deg, #FFF4CC 0%, #F5C451 52%, #D89B1D 100%);
          -webkit-background-clip: text; background-clip: text;
          -webkit-text-fill-color: transparent; color: transparent;
          filter: drop-shadow(0 8px 26px rgba(245, 196, 81, 0.28));
        }
        .ny27-title {
          margin: 0 0 14px;
          font-size: clamp(25px, 5vw, 36px); font-weight: 900;
          letter-spacing: -0.02em; line-height: 1.1; color: #fff;
        }
        .ny27-message {
          margin: 0 auto 10px; max-width: 420px;
          font-size: 15px; line-height: 1.65; color: rgba(255,255,255,0.84);
        }
        .ny27-message-strong {
          margin-bottom: 0; color: #fff; font-weight: 700;
        }
        .ny27-route {
          margin: 20px auto 22px; max-width: 430px;
          padding: 11px 16px; border-radius: 14px;
          background: rgba(245, 196, 81, 0.12);
          border: 1px solid rgba(245, 196, 81, 0.26);
          color: #FFE7A3; font-size: 14px; font-weight: 700; line-height: 1.45;
        }
        .ny27-cta {
          display: inline-flex; align-items: center; justify-content: center;
          min-height: 50px; padding: 14px 30px; border: none; border-radius: 14px;
          background: linear-gradient(135deg, #FFE7A3 0%, #F5C451 45%, #E0A52E 100%);
          color: #07182B; font-size: 15px; font-weight: 900; cursor: pointer;
          box-shadow: 0 14px 34px rgba(245, 196, 81, 0.34);
          transition: transform .2s, box-shadow .2s, filter .2s;
        }
        .ny27-cta:hover { transform: translateY(-2px); filter: brightness(1.04); box-shadow: 0 18px 40px rgba(245, 196, 81, 0.45); }
        .ny27-cta:active { transform: translateY(0); }
        .ny27-footnote {
          margin-top: 18px; font-size: 11px; font-weight: 600;
          letter-spacing: 0.08em; text-transform: uppercase;
          color: rgba(255,255,255,0.42);
        }
        .ny27-sparkle {
          position: absolute; color: #F5C451; pointer-events: none;
          animation: ny27Twinkle 2.6s ease-in-out infinite alternate;
        }
        .ny27-sparkle-1 { top: 54px; left: 28px; font-size: 18px; animation-delay: .2s; }
        .ny27-sparkle-2 { top: 110px; right: 34px; font-size: 14px; animation-delay: .9s; }
        .ny27-sparkle-3 { bottom: 100px; left: 34px; font-size: 13px; animation-delay: 1.4s; }
        .ny27-sparkle-4 { top: 44%; right: 22px; font-size: 16px; animation-delay: .5s; }
        @keyframes ny27Fade { from { opacity: 0; } to { opacity: 1; } }
        @keyframes ny27Pop {
          from { opacity: 0; transform: translateY(18px) scale(0.96); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes ny27Twinkle {
          from { opacity: .25; transform: scale(.85) rotate(0deg); }
          to { opacity: .95; transform: scale(1.12) rotate(18deg); }
        }
        @media (max-width: 480px) {
          .ny27-overlay { padding: 12px; }
          .ny27-card { padding: 28px 20px 24px; border-radius: 22px; }
          .ny27-message { font-size: 14px; }
          .ny27-route { margin: 16px auto 18px; font-size: 13px; }
          .ny27-cta { width: 100%; padding: 14px 20px; }
          .ny27-sparkle-1, .ny27-sparkle-3 { display: none; }
        }
        @media (prefers-reduced-motion: reduce) {
          .ny27-overlay, .ny27-card, .ny27-sparkle { animation: none; }
        }
      `}</style>
    </div>
  );
}
