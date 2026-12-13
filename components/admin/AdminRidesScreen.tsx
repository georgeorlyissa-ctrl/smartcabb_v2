import { useState, useEffect, useMemo, useCallback } from 'react';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Badge } from '../ui/badge';
import { useAppState } from '../../hooks/useAppState';
import { supabase } from '../../lib/supabase';
import { projectId, publicAnonKey } from '../../utils/supabase/info';
import { toast } from '../../lib/toast';

const API = `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52`;

const DONE = ['completed', 'rated'];
const LIVE = ['accepted', 'enroute', 'arrived', 'in_progress'];
const CLOSABLE = ['accepted', 'enroute', 'arrived', 'in_progress', 'started', 'waiting'];
const LIVE_MAX_AGE_MS = 4 * 60 * 60 * 1000;

const STATUS_STYLE: Record<string, string> = {
  completed: 'bg-green-100 text-green-800',
  rated: 'bg-green-100 text-green-800',
  cancelled: 'bg-red-100 text-red-800',
  no_driver_found: 'bg-orange-100 text-orange-800',
  in_progress: 'bg-blue-100 text-blue-800',
  accepted: 'bg-blue-100 text-blue-800',
  enroute: 'bg-blue-100 text-blue-800',
  arrived: 'bg-blue-100 text-blue-800',
  searching: 'bg-yellow-100 text-yellow-800',
  pending: 'bg-yellow-100 text-yellow-800',
  scheduled: 'bg-purple-100 text-purple-800',
  confirmed: 'bg-green-100 text-green-800',
};

function tsOf(r: any): number {
  return new Date(r.createdAt || r.created_at || r.createdAt || 0).getTime() || 0;
}

export function AdminRidesScreen({ onBack }: { onBack?: () => void }) {
  const { setCurrentScreen } = useAppState();
  const [rides, setRides] = useState<any[]>([]);
  const [reservations, setReservations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'immediate' | 'reserved' | 'fraud'>('immediate');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [signals, setSignals] = useState<any[]>([]);
  const [sweeping, setSweeping] = useState(false);
  const [sweepResult, setSweepResult] = useState<any>(null);
  const [closingRideId, setClosingRideId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rr, rs] = await Promise.all([
        fetch(`${API}/admin/rides?limit=1000`, { headers: { 'Authorization': `Bearer ${publicAnonKey}` } }).then((r) => r.json()),
        fetch(`${API}/reservations/admin/all?status=all&limit=500`, { headers: { 'Authorization': `Bearer ${publicAnonKey}` } }).then((r) => r.json()),
      ]);
      if (rr.success) setRides(rr.rides || []);
      if (rs.success) setReservations(rs.rides || []);
    } catch (e) {
      console.error(e);
      toast.error('Erreur chargement');
    } finally {
      setLoading(false);
    }
  }, []);

  // 🔄 Rafraîchissement auto (30 s) : les paiements de réservation (acompte à
  // la commande, solde à la clôture) apparaissent sans recharger la page.
  useEffect(() => {
    void load();
    const iv = setInterval(() => { void load(); }, 30_000);
    return () => clearInterval(iv);
  }, [load]);

  const stats = useMemo(() => {
    const now = Date.now();
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    const weekStart = now - 7 * 24 * 3600 * 1000;
    const monthStart = now - 30 * 24 * 3600 * 1000;
    const done = rides.filter((r) => DONE.includes(r.status));
    const live = rides.filter((r) => {
      if (!LIVE.includes(r.status)) return false;
      const t = tsOf(r);
      return t && now - t <= LIVE_MAX_AGE_MS;
    });
    const inDay = (r: any) => tsOf(r) >= dayStart.getTime();
    return {
      total: rides.length,
      done: done.length,
      cancelled: rides.filter((r) => r.status === 'cancelled').length,
      reserved: reservations.filter((r) => r.status === 'scheduled' || r.status === 'confirmed').length,
      live: live.length,
      today: rides.filter(inDay).length,
      week: rides.filter((r) => tsOf(r) >= weekStart).length,
      month: rides.filter((r) => tsOf(r) >= monthStart).length,
    };
  }, [rides, reservations]);

  const filteredRides = useMemo(() => {
    const q = search.toLowerCase();
    const filtered = rides
      .filter((r) => statusFilter === 'all' || r.status === statusFilter)
      .filter((r) => !q ||
        (r.passengerName || '').toLowerCase().includes(q) ||
        (r.driverName || '').toLowerCase().includes(q) ||
        (r.pickup_address || r.pickup?.address || '').toLowerCase().includes(q) ||
        (r.dropoff_address || r.destination?.address || '').toLowerCase().includes(q))
      .sort((a, b) => tsOf(b) - tsOf(a));
    // Les courses encore actives (donc clôturables) restent toujours visibles,
    // même si l'historique du jour est très long.
    const active = filtered.filter((r) => CLOSABLE.includes(r.status));
    const recent = filtered.filter((r) => !CLOSABLE.includes(r.status)).slice(0, 200);
    return [...active, ...recent];
  }, [rides, statusFilter, search]);

  const filteredReservations = useMemo(() => {
    const q = search.toLowerCase();
    return reservations
      .filter((r) => !q || (r.pickup_address || '').toLowerCase().includes(q) || (r.dropoff_address || '').toLowerCase().includes(q))
      .sort((a, b) => new Date(`${b.scheduled_date}T${b.scheduled_time || '00:00'}`).getTime() - new Date(`${a.scheduled_date}T${a.scheduled_time || '00:00'}`).getTime())
      .slice(0, 200);
  }, [reservations, search]);

  const kpis = [
    { label: 'Courses totales', value: stats.total, color: 'bg-blue-100 text-blue-700' },
    { label: 'Achevées', value: stats.done, color: 'bg-green-100 text-green-700' },
    { label: 'Annulées', value: stats.cancelled, color: 'bg-red-100 text-red-700' },
    { label: 'Réservées', value: stats.reserved, color: 'bg-purple-100 text-purple-700' },
    { label: 'En direct', value: stats.live, color: 'bg-cyan-100 text-cyan-700' },
    { label: "Aujourd'hui", value: stats.today, color: 'bg-amber-100 text-amber-700' },
    { label: '7 derniers jours', value: stats.week, color: 'bg-indigo-100 text-indigo-700' },
    { label: '30 derniers jours', value: stats.month, color: 'bg-gray-200 text-gray-700' },
  ];

  const statuses = ['all', ...Array.from(new Set(rides.map((r) => r.status).filter(Boolean)))];

  // 💰 Paiements des réservations : 50 % d'acompte à la commande, le solde à la
  // clôture de la course. Ces totaux se recalculent à chaque rafraîchissement
  // (30 s) pour un suivi « temps réel » sans recharger la page.
  const payments = useMemo(() => {
    let depositsReceived = 0;
    let depositsPending = 0;
    let remainingExpected = 0;
    let remaindersCollected = 0;
    for (const r of reservations) {
      if (r.status === 'cancelled') continue;
      const total = Number(r.estimated_price) || 0;
      const half = Math.round(total / 2);
      const upcoming = r.status === 'scheduled' || r.status === 'confirmed';
      if (r.deposit_received) {
        depositsReceived += half;
        if (upcoming) remainingExpected += total - half;
      } else if (upcoming) {
        depositsPending += half;
      }
    }
    for (const r of rides) {
      if (!DONE.includes(r.status)) continue;
      const dep = Number(r.scheduledDepositPaid || r.depositPaid || 0);
      if (dep > 0) remaindersCollected += Number(r.amountDue || 0);
    }
    return { depositsReceived, depositsPending, remainingExpected, remaindersCollected };
  }, [rides, reservations]);

  const loadSignals = async () => {
    try {
      const resp = await fetch(`${API}/rides/admin/fraud-signals`, {
        headers: { 'Authorization': `Bearer ${publicAnonKey}` },
      });
      const j = await resp.json();
      if (j.success) setSignals(j.signals || []);
    } catch (e) {
      console.error(e);
    }
  };

  const runSweep = async (dryRun: boolean) => {
    if (!dryRun && !confirm('Lancer le balayage anti-fraude ? (démarrages auto, annulations timeout, clôtures)')) return;
    setSweeping(true);
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) {
      setSweeping(false);
      toast.error('Session administrateur requise — déconnectez-vous puis reconnectez-vous');
      return;
    }
    const call = async () => fetch(`${API}/rides/sweep-fraud${dryRun ? '?dryRun=true' : ''}`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    try {
      let resp: Response;
      try {
        resp = await call();
      } catch (e) {
        // Réseau instable : 1 nouvel essai avant d'alerter
        await new Promise((r) => setTimeout(r, 1500));
        resp = await call();
      }
      const j = await resp.json();
      if (!resp.ok || !j.success) throw new Error(j.error || `Erreur serveur (${resp.status})`);
      setSweepResult(j);
      if (!dryRun) {
        toast.success(`Balayage : ${j.autoStarted.length} démarrée(s), ${j.autoCancelled.length} annulée(s), ${j.autoCompleted.length} clôturée(s)`);
        loadSignals();
      } else {
        toast.info(`Simulation : ${j.autoStarted.length} à démarrer, ${j.autoCancelled.length} à annuler, ${j.autoCompleted.length} à clôturer`);
      }
    } catch (e) {
      console.error('Balayage:', e);
      toast.error(e instanceof TypeError ? 'Connexion instable — réessayez' : (e instanceof Error ? e.message : 'Erreur'));
    } finally {
      setSweeping(false);
    }
  };
  const closeRide = async (r: any) => {
    const total = Number(r.scheduledTotalPrice) || 0;
    const deposit = Number(r.scheduledDepositPaid || r.depositPaid) || 0;
    const amount = total > 0
      ? Math.max(0, Number(r.amountDue ?? total - deposit))
      : Number(r.finalPrice || r.totalPrice || r.actualPrice || r.estimatedPrice || 0);
    const label = `${r.pickup_address || r.pickup?.address || '—'} → ${r.dropoff_address || r.destination?.address || '—'}`;
    if (!confirm(`Clôturer cette course ?\n\n${label}\nMontant à encaisser : ${amount.toLocaleString('fr-FR')} CDF\n\nLe passager sera redirigé vers le paiement.`)) return;

    setClosingRideId(r.id);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token || publicAnonKey;
      const resp = await fetch(`${API}/rides/complete`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ rideId: r.id, actualCost: amount }),
      });
      const j = await resp.json().catch(() => null);
      if (!resp.ok || !j?.success) throw new Error(j?.error || `Erreur ${resp.status}`);
      toast.success('Course clôturée — passager et chauffeur libérés');
      await load();
    } catch (e) {
      console.error('Clôture course:', e);
      toast.error(e instanceof Error ? e.message : 'Impossible de clôturer la course');
    } finally {
      setClosingRideId(null);
    }
  };

  const STATUS_FR: Record<string, string> = {
    all: 'Tous statuts',
    searching: 'En recherche',
    pending: 'En attente',
    accepted: 'Acceptée',
    enroute: 'En route',
    arrived: 'Arrivé',
    in_progress: 'En cours',
    completed: 'Terminée',
    rated: 'Terminée (notée)',
    cancelled: 'Annulée',
    no_driver_found: 'Sans chauffeur',
  };

  // Par catégorie : nombre + revenus (effectuées uniquement pour les revenus)
  const normCat = (c: any) => (c || 'smart_standard').toLowerCase();
  const byCategory = useMemo(() => {
    const map = new Map<string, { count: number; done: number; revenue: number }>();
    rides.forEach((r) => {
      const c = normCat(r.vehicle_category || r.vehicleCategory || r.vehicleType || r.category);
      const e = map.get(c) || { count: 0, done: 0, revenue: 0 };
      e.count++;
      if (DONE.includes(r.status)) {
        e.done++;
        e.revenue += Number(r.total_amount || r.totalPrice || r.finalPrice || 0);
      }
      map.set(c, e);
    });
    const order = ['smart_standard', 'smart_standard_clim', 'smart_standard_no_clim', 'smart_confort', 'smart_plus', 'smart_business'];
    return [...map.entries()].sort((a, b) => {
      const ia = order.indexOf(a[0]);
      const ib = order.indexOf(b[0]);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }, [rides]);

  const CAT_LABELS: Record<string, string> = {
    smart_standard: 'SmartCabb Standard',
    smart_standard_clim: 'SmartCabb Standard', // 🚦 une seule catégorie Standard
    smart_standard_no_clim: 'SmartCabb Standard', // 🚦 variante en pause → affichée comme Standard
    smart_confort: 'SmartCabb Confort',
    smart_plus: 'SmartCabb Familiale',
    smart_business: 'SmartCabb Business',
  };

  return (
    <div className="p-6">
      <div className="flex items-center gap-3 mb-6">
        <Button variant="ghost" size="sm" onClick={() => (onBack ? onBack() : setCurrentScreen('admin-dashboard'))}>
          ←
        </Button>
        <h1 className="text-xl font-bold">Gestion des courses</h1>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        {kpis.map((k) => (
          <Card key={k.label} className="p-4">
            <p className="text-xs text-gray-500">{k.label}</p>
            <p className="text-2xl font-bold mt-1">
              <span className={`inline-block px-2 rounded-lg ${k.color}`}>{k.value}</span>
            </p>
          </Card>
        ))}
      </div>

      {/* 💰 Paiements des réservations — acompte à la commande, solde à la clôture */}
      <Card className="p-4 mb-6 border-emerald-200 bg-emerald-50/60">
        <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
          <p className="text-sm font-bold text-emerald-900">💰 Paiements des réservations</p>
          <span className="text-[11px] text-emerald-700">Mise à jour automatique toutes les 30 s</span>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <div>
            <p className="text-xs text-gray-600">Acomptes encaissés (50 %)</p>
            <p className="font-bold text-emerald-700">{payments.depositsReceived.toLocaleString()} CDF</p>
          </div>
          <div>
            <p className="text-xs text-gray-600">Acomptes en attente</p>
            <p className="font-bold text-amber-700">{payments.depositsPending.toLocaleString()} CDF</p>
          </div>
          <div>
            <p className="text-xs text-gray-600">Soldes à encaisser (réservations à venir)</p>
            <p className="font-bold text-blue-700">{payments.remainingExpected.toLocaleString()} CDF</p>
          </div>
          <div>
            <p className="text-xs text-gray-600">Soldes encaissés à la clôture</p>
            <p className="font-bold text-gray-800">{payments.remaindersCollected.toLocaleString()} CDF</p>
          </div>
        </div>
      </Card>

      <h2 className="text-sm font-bold text-gray-700 mb-2">Par catégorie (immédiates)</h2>      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 mb-6">
        {byCategory.map(([cat, e]) => (
          <Card key={cat} className="p-3">
            <p className="text-xs font-semibold text-gray-700">{CAT_LABELS[cat] || cat}</p>
            <p className="text-lg font-bold mt-1">{e.count} <span className="text-xs font-normal text-gray-500">courses</span></p>
            <p className="text-xs text-gray-600">{e.done} achevée{e.done > 1 ? 's' : ''}</p>
            <p className="text-xs font-semibold text-green-700">{e.revenue.toLocaleString()} CDF</p>
          </Card>
        ))}
        {byCategory.length === 0 && (
          <p className="text-sm text-gray-400 col-span-full">Aucune donnée</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <Button size="sm" variant={tab === 'immediate' ? 'default' : 'outline'} onClick={() => setTab('immediate')}>
          Immédiates ({rides.length})
        </Button>        <Button size="sm" variant={tab === 'reserved' ? 'default' : 'outline'} onClick={() => setTab('reserved')}>
          Réservées ({reservations.length})
        </Button>
        <Button size="sm" variant={tab === 'fraud' ? 'default' : 'outline'} onClick={() => { setTab('fraud'); loadSignals(); }}>
          🛡️ Anti-fraude
        </Button>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher passager, chauffeur, adresse…"
          className="flex-1 min-w-[180px] px-3 py-1.5 border border-gray-300 rounded-lg text-sm"
        />
        {tab === 'immediate' && (
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2 py-1.5 border border-gray-300 rounded-lg text-sm bg-white"
          >
            {statuses.map((s) => (
              <option key={s} value={s}>{STATUS_FR[s] || s}</option>
            ))}
          </select>
        )}
      </div>

      {loading ? (
        <p className="text-gray-500">Chargement…</p>
      ) : tab === 'fraud' ? (
        <div className="space-y-3">
          <Card className="p-4">
            <p className="text-sm font-bold mb-1">🛡️ Balayage anti-fraude</p>
            <p className="text-xs text-gray-500 mb-3">
              Démarrage auto si le chauffeur roule sans démarrer · annulation après 15 min sans démarrage ·
              clôture auto à destination · provision restituée si annulé avant démarrage.
            </p>
            <div className="flex gap-2 flex-wrap">
              <Button size="sm" variant="outline" disabled={sweeping} onClick={() => runSweep(true)}>
                {sweeping ? '…' : 'Simuler'}
              </Button>
              <Button size="sm" disabled={sweeping} onClick={() => runSweep(false)} className="bg-red-600 hover:bg-red-700">
                {sweeping ? '…' : 'Lancer le balayage'}
              </Button>
              <Button size="sm" variant="ghost" onClick={loadSignals}>Actualiser signaux</Button>
            </div>
            {sweepResult && (
              <p className="text-xs text-gray-600 mt-2">
                {sweepResult.dryRun ? 'Simulation' : 'Exécuté'} : {sweepResult.autoStarted.length} démarrée(s) ·
                {' '}{sweepResult.autoCancelled.length} annulée(s) · {sweepResult.autoCompleted.length} clôturée(s)
              </p>
            )}
          </Card>
          {signals.length === 0 && (
            <Card className="p-8 text-center text-gray-500">Aucun signal — tous les chauffeurs sont réguliers ✅</Card>
          )}
          {signals.filter((s) => s.score > 0 || s.noStartTimeouts > 0 || s.suspectStarts > 0).map((s) => (
            <Card key={s.driverId} className="p-3 border-red-200">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <p className="text-sm font-bold">🚩 {s.driverName} <span className="text-xs font-normal text-gray-400">· score {s.score} · {s.strikes} strike(s)</span></p>
                  <p className="text-xs text-gray-600 mt-1">
                    {s.accepts} acceptée(s) · {s.completed} terminée(s) · {s.cancelled} annulée(s) · taux {s.completionRate ?? '—'}%
                    {s.avgStartDelaySec != null ? ` · démarrage moyen ${Math.round(s.avgStartDelaySec / 60)} min` : ''}
                  </p>
                  <p className="text-xs text-red-600 font-medium mt-0.5">
                    {s.noStartTimeouts > 0 ? `⏱️ ${s.noStartTimeouts} démarrage(s) manqué(s) · ` : ''}
                    {s.suspectStarts > 0 ? `🚗 ${s.suspectStarts} démarrage(s) auto (mouvement sans start)` : ''}
                  </p>
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : tab === 'immediate' ? (
        <div className="space-y-2">
          {filteredRides.length === 0 && <Card className="p-8 text-center text-gray-500">Aucune course</Card>}
          {filteredRides.map((r) => (
            <Card key={r.id} className="p-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 min-w-0">
                  <Badge className={STATUS_STYLE[r.status] || 'bg-gray-100 text-gray-700'}>{STATUS_FR[r.status] || r.status}</Badge>
                  <span className="text-sm font-medium truncate">
                    {r.pickup_address || r.pickup?.address || '—'} → {r.dropoff_address || r.destination?.address || '—'}
                  </span>
                </div>
                <div className="text-xs text-gray-500 flex-shrink-0 text-right">
                  <div>{(r.passengerName || 'Passager')} · {(r.driverName || 'sans chauffeur')}</div>
                  <div className="font-semibold text-gray-700">
                    {Number(r.totalPrice || r.finalPrice || r.total_amount || r.estimatedPrice || 0).toLocaleString()} CDF
                  </div>
                  {Number(r.scheduledTotalPrice || 0) > 0 && (() => {
                    const total = Number(r.scheduledTotalPrice) || 0;
                    const deposit = Number(r.scheduledDepositPaid || r.depositPaid || 0);
                    const due = Number(r.amountDue ?? Math.max(0, total - deposit));
                    const closed = DONE.includes(r.status);
                    return (
                      <div className="mt-0.5 space-y-0.5 text-[11px]">
                        <div className="text-emerald-700">Acompte versé : {deposit.toLocaleString()} CDF ✓</div>
                        <div className={closed ? 'text-gray-700' : 'text-blue-700'}>
                          Reste à encaisser : {due.toLocaleString()} CDF{closed ? ' ✓' : ' (à la clôture)'}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
              {CLOSABLE.includes(r.status) && (
                <div className="mt-2 flex justify-end">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={closingRideId === r.id}
                    onClick={() => closeRide(r)}
                    className="border-orange-300 text-orange-800 hover:bg-orange-50"
                  >
                    {closingRideId === r.id ? 'Clôture…' : 'Clôturer la course'}
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          <Button size="sm" variant="outline" onClick={() => setCurrentScreen('admin-scheduled-rides')}>
            Gérer les réservations (attribuer, acompte) →
          </Button>
          {filteredReservations.length === 0 && <Card className="p-8 text-center text-gray-500">Aucune réservation</Card>}
          {filteredReservations.map((r) => (
            <Card key={r.id} className="p-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 min-w-0">
                  <Badge className={STATUS_STYLE[r.status] || 'bg-gray-100 text-gray-700'}>{r.status}</Badge>
                  {r.driver_status === 'accepted' && <Badge className="bg-green-100 text-green-800">🛡️ {r.driver_name}</Badge>}
                  <span className="text-sm font-medium truncate">
                    {r.scheduled_date} {(r.scheduled_time || '').slice(0, 5)} · {r.pickup_address} → {r.dropoff_address}
                  </span>
                </div>
                <div className="text-xs text-gray-500 flex-shrink-0 text-right">
                  <div className="font-semibold text-gray-700">{Number(r.estimated_price || 0).toLocaleString()} CDF</div>
                  <div className="text-emerald-700">
                    Acompte : {Math.round((Number(r.estimated_price) || 0) / 2).toLocaleString()} CDF {r.deposit_received ? '✓ reçu' : '— en attente'}
                  </div>
                  <div className="text-blue-700">
                    Reste à la clôture : {Math.round((Number(r.estimated_price) || 0) / 2).toLocaleString()} CDF
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
