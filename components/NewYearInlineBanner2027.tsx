import { useLanguage } from '../contexts/LanguageContext';
import { isNewYear2027Active } from '../lib/new-year-2027';

/**
 * Message de vœux 2027 discret, affiché directement dans le hero des pages
 * vitrine (en complément de la modale affichée une fois par navigateur).
 */
export function NewYearInlineBanner2027() {
  const { language } = useLanguage();
  if (!isNewYear2027Active()) return null;

  const fr = language === 'fr';

  return (
    <div
      role="note"
      aria-label={fr ? 'Message de bonne année 2027' : 'Happy New Year 2027 message'}
      className="ny27-inline-wrap"
    >
      <div className="ny27-inline-frame">
        <div className="ny27-inline">
          <span className="ny27-inline-sparkle ny27-inline-sparkle-a" aria-hidden="true">✦</span>
          <span className="ny27-inline-title">
            {fr ? 'Bonne année 2027' : 'Happy New Year 2027'}
          </span>
          <span className="ny27-inline-sep" aria-hidden="true">•</span>
          <span className="ny27-inline-text">
            {fr
              ? 'Toute l’équipe SmartCabb vous souhaite santé, réussite et trajets sereins.'
              : 'The entire SmartCabb team wishes you health, success, and smooth rides.'}
          </span>
          <span className="ny27-inline-sparkle ny27-inline-sparkle-b" aria-hidden="true">✦</span>
        </div>
      </div>

      <style>{`
        .ny27-inline-wrap {
          display: flex;
          justify-content: center;
          width: fit-content;
          max-width: min(94vw, 760px);
          margin: 0 auto 18px;
        }
        .ny27-inline-frame {
          position: relative;
          padding: 1.5px;
          border-radius: 999px;
          background: linear-gradient(
            120deg,
            rgba(255, 231, 163, 0.98) 0%,
            rgba(245, 196, 81, 0.38) 22%,
            rgba(255, 255, 255, 0.92) 48%,
            rgba(245, 196, 81, 0.38) 74%,
            rgba(224, 165, 46, 0.98) 100%
          );
          background-size: 240% 100%;
          box-shadow:
            0 10px 32px rgba(0, 0, 0, 0.30),
            0 0 26px rgba(245, 196, 81, 0.20);
          animation: ny27InlineShine 5.5s linear infinite;
        }
        .ny27-inline {
          display: flex;
          align-items: center;
          justify-content: center;
          flex-wrap: wrap;
          gap: 5px 10px;
          padding: 10px 21px;
          border-radius: 999px;
          background:
            radial-gradient(circle at 12% 0%, rgba(245, 196, 81, 0.22), transparent 45%),
            linear-gradient(135deg, rgba(7, 24, 43, 0.93) 0%, rgba(11, 46, 79, 0.86) 55%, rgba(11, 59, 115, 0.80) 100%);
          -webkit-backdrop-filter: blur(10px);
          backdrop-filter: blur(10px);
          color: #fff;
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
          font-size: clamp(12px, 1.05vw, 13.5px);
          font-weight: 600;
          line-height: 1.5;
          text-align: center;
          letter-spacing: 0.01em;
        }
        .ny27-inline-title {
          font-weight: 900;
          font-size: 1.08em;
          letter-spacing: 0.02em;
          background: linear-gradient(180deg, #FFF7D6 0%, #F5C451 58%, #E0A52E 100%);
          -webkit-background-clip: text;
          background-clip: text;
          -webkit-text-fill-color: transparent;
          color: transparent;
          filter: drop-shadow(0 1px 8px rgba(245, 196, 81, 0.28));
        }
        .ny27-inline-text {
          color: rgba(255, 255, 255, 0.92);
        }
        .ny27-inline-sep {
          color: rgba(245, 196, 81, 0.75);
          font-weight: 900;
        }
        .ny27-inline-sparkle {
          display: inline-block;
          color: #F5C451;
          font-size: 1.05em;
          filter: drop-shadow(0 0 6px rgba(245, 196, 81, 0.65));
          animation: ny27InlineTwinkle 2.4s ease-in-out infinite alternate;
        }
        .ny27-inline-sparkle-a { animation-delay: 0.2s; }
        .ny27-inline-sparkle-b { animation-delay: 1.1s; }
        @keyframes ny27InlineShine {
          0% { background-position: 0% 50%; }
          100% { background-position: 240% 50%; }
        }
        @keyframes ny27InlineTwinkle {
          from { opacity: 0.45; transform: scale(0.86) rotate(0deg); }
          to { opacity: 1; transform: scale(1.16) rotate(20deg); }
        }
        @media (max-width: 600px) {
          .ny27-inline-frame { border-radius: 20px; }
          .ny27-inline { border-radius: 20px; padding: 10px 14px; }
          .ny27-inline-sep { display: none; }
        }
        @media (prefers-reduced-motion: reduce) {
          .ny27-inline-frame, .ny27-inline-sparkle { animation: none; }
        }
      `}</style>
    </div>
  );
}
