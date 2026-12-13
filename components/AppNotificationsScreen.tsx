/**
 * 🔔 BOÎTE DE RÉCEPTION — APPS CONDUCTEUR & PASSAGER
 * Liste les messages diffusés depuis le panel admin (bonus, news, infos).
 * Les "lus" sont mémorisés en local (localStorage).
 */

import { useState, useEffect, useCallback } from 'react';
import { Card } from './ui/card';
import { Button } from './ui/button';
import { projectId, publicAnonKey } from '../utils/supabase/info';

const API = `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52`;

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  createdAt: string;
}

const ArrowLeftIcon = ({ className = 'w-5 h-5' }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
  </svg>
);

const BellIcon = ({ className = 'w-5 h-5' }: { className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
  </svg>
);

function readKey(target: string): string {
  return `sc_notif_read_${target}`;
}

function localKey(target: string): string {
  return `sc_notif_local_${target}`;
}

/** Notifications locales de l'appareil (ex: accusé de réception d'une réservation) */
export function getLocalNotifications(target: string): AppNotification[] {
  try {
    const raw = JSON.parse(localStorage.getItem(localKey(target)) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

/** Ajoute une notification locale visible dans la cloche + rafraîchit le badge */
export function addLocalNotification(target: string, title: string, message: string, id?: string): AppNotification {
  const notif: AppNotification = {
    id: id || `local_${Date.now()}`,
    title,
    message,
    createdAt: new Date().toISOString(),
  };
  try {
    const existing = getLocalNotifications(target);
    if (existing.some((n) => n.id === notif.id)) return notif;
    const list = [notif, ...existing].slice(0, 20);
    localStorage.setItem(localKey(target), JSON.stringify(list));
  } catch {}
  try { window.dispatchEvent(new Event('sc:notif-updated')); } catch {}
  return notif;
}

/** Accusés de réservation persistés côté serveur (uniformes sur tous les appareils) */
export async function fetchReservationNotifs(userId: string): Promise<AppNotification[]> {
  try {
    const resp = await fetch(`${API}/reservations/mine/${encodeURIComponent(userId)}`, {
      headers: { 'Authorization': `Bearer ${publicAnonKey}` },
    });
    const data = await resp.json();
    return data.success ? (data.notifications || []) : [];
  } catch {
    return [];
  }
}

/** Nécessite l'id passager : stocké à la connexion (voir LoginScreen) */
export function getPassengerNotifUserId(): string | null {
  try {
    const raw = localStorage.getItem('smartcab_current_user');
    if (!raw) return null;
    const u = JSON.parse(raw);
    return u?.id || null;
  } catch {
    return null;
  }
}

/** Id conducteur pour ses accusés serveur (cloche uniforme) */
export function getDriverNotifUserId(): string | null {
  try {
    const raw = localStorage.getItem('smartcab_current_driver');
    if (!raw) return null;
    const d = JSON.parse(raw);
    return d?.id || null;
  } catch {
    return null;
  }
}

export function getReadIds(target: string): string[] {
  try {
    return JSON.parse(localStorage.getItem(readKey(target)) || '[]');
  } catch {
    return [];
  }
}

/** Ajoute des identifiants à la liste des notifications lues (union). */
export function markReadIds(target: string, ids: string[]): string[] {
  try {
    const existing = new Set(getReadIds(target));
    for (const id of ids) if (id) existing.add(id);
    // Conserve les 500 derniers identifiants pour éviter une croissance infinie.
    const merged = Array.from(existing).slice(-500);
    localStorage.setItem(readKey(target), JSON.stringify(merged));
    try { window.dispatchEvent(new Event('sc:notif-updated')); } catch {}
    return merged;
  } catch {
    return getReadIds(target);
  }
}

export function markAllRead(target: string, ids: string[]): void {
  markReadIds(target, ids);
}

/** Fusionne réservations (serveur), locales et annonces — sans doublons, triées */
function mergeNotifs(server: AppNotification[], locals: AppNotification[], broadcasts: AppNotification[]): AppNotification[] {
  const seen = new Set<string>();
  const out: AppNotification[] = [];
  for (const n of [...server, ...locals, ...broadcasts]) {
    if (!n || !n.id || seen.has(n.id)) continue;
    seen.add(n.id);
    out.push(n);
  }
  return out.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}
/** Compte les non-lus pour la pastille de la cloche */
export function useUnreadNotifications(target: 'drivers' | 'passengers'): number {
  const [unread, setUnread] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const resp = await fetch(`${API}/fcm/inbox?target=${target}`, {
        headers: { 'Authorization': `Bearer ${publicAnonKey}` },
      });
      const data = await resp.json();
      const broadcasts: AppNotification[] = data.success ? (data.notifications || []) : [];
      const uid = target === 'passengers' ? getPassengerNotifUserId() : getDriverNotifUserId();
      const server: AppNotification[] = uid ? await fetchReservationNotifs(uid) : [];
      const locals = getLocalNotifications(target);
      const all = mergeNotifs(server, locals, broadcasts);
      const read = new Set(getReadIds(target));
      setUnread(all.filter((n) => !read.has(n.id)).length);
    } catch {}
  }, [target]);

  useEffect(() => {
    refresh();
    const iv = setInterval(refresh, 60000);
    const onLocal = () => refresh();
    window.addEventListener('sc:notif-updated', onLocal);
    return () => {
      clearInterval(iv);
      window.removeEventListener('sc:notif-updated', onLocal);
    };
  }, [refresh]);

  return unread;
}

export function NotificationBell({
  target,
  onOpen,
  dark = false,
}: {
  target: 'drivers' | 'passengers';
  onOpen: () => void;
  dark?: boolean;
}) {
  const unread = useUnreadNotifications(target);
  return (
    <button
      onClick={onOpen}
      className={`relative w-9 h-9 rounded-full flex items-center justify-center transition-colors flex-shrink-0 ${
        unread > 0
          ? 'bg-red-50 text-red-600 hover:bg-red-100'
          : dark
            ? 'bg-white/20 hover:bg-white/30 text-white'
            : 'bg-gray-100 hover:bg-gray-200 text-gray-600'
      }`}
      aria-label="Notifications"
    >
      <BellIcon className="w-5 h-5" />
      {unread > 0 && (
        <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
          {unread > 9 ? '9+' : unread}
        </span>
      )}
    </button>
  );
}

export function AppNotificationsScreen({
  target,
  title,
  onBack,
}: {
  target: 'drivers' | 'passengers';
  title: string;
  onBack: () => void;
}) {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [readIds, setReadIds] = useState<Set<string>>(() => new Set(getReadIds(target)));

  const markOneRead = useCallback((id: string) => {
    if (!id) return;
    const merged = markReadIds(target, [id]);
    setReadIds(new Set(merged));
  }, [target]);

  const markEveryRead = useCallback(() => {
    const merged = markReadIds(target, items.map((n) => n.id));
    setReadIds(new Set(merged));
  }, [items, target]);

  const fetchInbox = useCallback(async () => {
    try {
      const resp = await fetch(`${API}/fcm/inbox?target=${target}`, {
        headers: { 'Authorization': `Bearer ${publicAnonKey}` },
      });
      const data = await resp.json();
      const broadcasts: AppNotification[] = data.success ? (data.notifications || []) : [];
      const uid = target === 'passengers' ? getPassengerNotifUserId() : getDriverNotifUserId();
      const server: AppNotification[] = uid ? await fetchReservationNotifs(uid) : [];
      const all = mergeNotifs(server, getLocalNotifications(target), broadcasts);
      setItems(all);
      setReadIds(new Set(getReadIds(target)));
    } catch {
      setItems(getLocalNotifications(target));
      setReadIds(new Set(getReadIds(target)));
    }
    finally {
      setLoading(false);
    }
  }, [target]);

  useEffect(() => {
    fetchInbox();
  }, [fetchInbox]);

  return (
    <div className="min-h-screen bg-gray-50 pb-10 pb-safe-page">
      <div className="bg-white shadow-sm border-b border-gray-200 sticky top-0 z-10 pt-safe">
        <div className="flex items-center gap-3 px-4 py-3">
          <Button variant="ghost" size="icon" onClick={onBack} className="flex-shrink-0">
            <ArrowLeftIcon />
          </Button>
          <p className="text-base font-bold text-gray-900 flex-1">{title}</p>
          {items.some((n) => !readIds.has(n.id)) && (
            <button
              type="button"
              onClick={markEveryRead}
              className="text-xs font-semibold text-blue-600 hover:text-blue-800 px-2 py-1 rounded-lg hover:bg-blue-50"
            >
              Tout marquer lu
            </button>
          )}
        </div>
      </div>

      <div className="px-4 pt-4 space-y-3">
        {loading ? (
          <div className="flex items-center justify-center py-14">
            <div className="w-5 h-5 border-2 border-gray-200 border-t-blue-500 rounded-full animate-spin mr-2" />
            <span className="text-sm text-gray-400">Chargement…</span>
          </div>
        ) : items.length === 0 ? (
          <Card className="p-10 text-center">
            <div className="text-4xl mb-3">🔔</div>
            <p className="font-medium text-gray-700">Aucun message</p>
            <p className="text-xs text-gray-400 mt-1">Les annonces SmartCabb apparaîtront ici</p>
          </Card>
        ) : (
          items.map((n) => {
            const unread = !readIds.has(n.id);
            return (
              <Card
                key={n.id}
                onClick={() => markOneRead(n.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    markOneRead(n.id);
                  }
                }}
                className={`p-4 cursor-pointer transition-colors ${
                  unread
                    ? 'bg-blue-50/70 border-blue-200 hover:bg-blue-50'
                    : 'bg-white hover:bg-gray-50'
                }`}
              >
                <div className="flex items-start gap-2">
                  <span
                    aria-hidden="true"
                    className={`mt-1.5 h-2 w-2 rounded-full flex-shrink-0 ${
                      unread ? 'bg-blue-500' : 'bg-transparent'
                    }`}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className={`text-sm ${unread ? 'font-bold text-gray-900' : 'font-medium text-gray-700'}`}>
                        {n.title}
                      </p>
                      {unread && (
                        <span className="text-[10px] font-bold uppercase bg-blue-600 text-white px-1.5 py-0.5 rounded-full">
                          Nouveau
                        </span>
                      )}
                    </div>
                    <p className={`text-sm mt-1 whitespace-pre-line ${unread ? 'text-gray-700' : 'text-gray-500'}`}>
                      {n.message}
                    </p>
                    <p className="text-xs text-gray-400 mt-2">
                      {new Date(n.createdAt).toLocaleString('fr-FR', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </div>
                </div>
              </Card>
            );
          })
        )}
      </div>
    </div>
  );
}
