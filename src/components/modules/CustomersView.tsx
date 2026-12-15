import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  Mail,
  Phone,
  Search,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { useRmsStore } from '../../store/useRmsStore';
import type { CustomerRecord } from '../../types/rms';
import { Button, Card, EmptyState, ModalDialog, StatusTag } from '../ui/Primitives';

export const CustomersView: React.FC = () => {
  const {
    tables,
    reservations,
    createReservation,
    updateReservationStatus,
    apiFetch,
    pushToast,
  } = useRmsStore();

  const [tab, setTab] = useState<'reservations' | 'customers'>('reservations');
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [loadingCustomers, setLoadingCustomers] = useState(true);
  const [search, setSearch] = useState('');

  // Book reservation modal
  const [resModalOpen, setResModalOpen] = useState(false);
  const [resTableId, setResTableId] = useState('');
  const [resGuestName, setResGuestName] = useState('');
  const [resGuestPhone, setResGuestPhone] = useState('+92 300 ');
  const [resPartySize, setResPartySize] = useState(4);
  const [resTime, setResTime] = useState('8:30 PM');
  const [resBusy, setResBusy] = useState(false);

  // Add customer modal
  const [custModalOpen, setCustModalOpen] = useState(false);
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('+92 300 ');
  const [custEmail, setCustEmail] = useState('');
  const [custNotes, setCustNotes] = useState('');
  const [custBusy, setCustBusy] = useState(false);

  const loadCustomers = useCallback(async () => {
    setLoadingCustomers(true);
    try {
      const res = await apiFetch('/api/customers');
      if (res.ok) {
        const data = (await res.json()) as { customers: CustomerRecord[] };
        setCustomers(data.customers);
      }
    } catch {
      // Ignore transient error
    } finally {
      setLoadingCustomers(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void loadCustomers();
  }, [loadCustomers, reservations.length]);

  const filteredReservations = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return reservations;
    return reservations.filter(
      (r) =>
        r.guestName.toLowerCase().includes(q) ||
        r.guestPhone.toLowerCase().includes(q) ||
        r.tableNumber.toLowerCase().includes(q)
    );
  }, [reservations, search]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
    );
  }, [customers, search]);

  const handleBookReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resTableId || !resGuestName.trim() || !resGuestPhone.trim()) return;
    setResBusy(true);
    const ok = await createReservation({
      tableId: resTableId,
      guestName: resGuestName.trim(),
      guestPhone: resGuestPhone.trim(),
      partySize: resPartySize,
      reservedTime: resTime.trim(),
    });
    setResBusy(false);
    if (ok) {
      setResModalOpen(false);
      void loadCustomers();
    }
  };

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!custName.trim()) return;
    setCustBusy(true);
    try {
      const res = await apiFetch('/api/customers', {
        method: 'POST',
        body: JSON.stringify({
          name: custName.trim(),
          phone: custPhone.trim(),
          email: custEmail.trim(),
          notes: custNotes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to save guest');
      pushToast({
        title: 'Guest Profile Added',
        description: `${custName.trim()} added to customer directory.`,
        variant: 'success',
      });
      setCustModalOpen(false);
      setCustName('');
      setCustPhone('+92 300 ');
      setCustEmail('');
      setCustNotes('');
      await loadCustomers();
    } catch (error) {
      pushToast({
        title: 'Save Failed',
        description: error instanceof Error ? error.message : 'Unable to add guest.',
        variant: 'error',
      });
    } finally {
      setCustBusy(false);
    }
  };

  const resTone = (status: string): 'blue' | 'emerald' | 'red' | 'amber' => {
    if (status === 'CONFIRMED') return 'blue';
    if (status === 'SEATED') return 'emerald';
    if (status === 'CANCELLED') return 'red';
    return 'amber';
  };

  return (
    <div className="space-y-6">
      <Card className="p-6 bg-ember-gradient text-white border-transparent flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-[#FF8C32] font-semibold">
            <Users className="w-4 h-4" />
            <span>Guest Profiles & Floor Bookings</span>
          </div>
          <h2 className="text-xl font-bold font-display">Customer Directory & Reservations</h2>
          <p className="text-xs text-white/75 max-w-2xl">
            Manage upcoming table reservations, seat confirmed parties directly onto the floor, and
            track repeat diner preferences.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="dark"
            onClick={() => setCustModalOpen(true)}
            className="whitespace-nowrap"
          >
            <UserPlus className="w-4 h-4" />
            <span>Add Guest</span>
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              const firstAvail =
                tables.find((t) => t.status === 'AVAILABLE')?.id ?? tables[0]?.id ?? '';
              setResTableId(firstAvail);
              setResGuestName('');
              setResGuestPhone('+92 300 ');
              setResPartySize(4);
              setResTime('8:30 PM');
              setResModalOpen(true);
            }}
            className="whitespace-nowrap"
          >
            <CalendarPlus className="w-4 h-4" />
            <span>Book Table</span>
          </Button>
        </div>
      </Card>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 w-fit">
          <button
            onClick={() => setTab('reservations')}
            className={cn(
              'px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors',
              tab === 'reservations'
                ? 'bg-[#FF6B00] text-white'
                : 'text-neutral-600 dark:text-neutral-400'
            )}
          >
            Reservations ({reservations.length})
          </button>
          <button
            onClick={() => setTab('customers')}
            className={cn(
              'px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors',
              tab === 'customers'
                ? 'bg-[#FF6B00] text-white'
                : 'text-neutral-600 dark:text-neutral-400'
            )}
          >
            Guest Directory ({customers.length})
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search guest name, phone, table..."
            className="w-full h-9 pl-9 pr-3 rounded-xl text-xs bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 focus:outline-none focus:border-[#FF6B00]"
          />
        </div>
      </div>

      {tab === 'reservations' && (
        <Card className="overflow-hidden">
          {filteredReservations.length === 0 ? (
            <div className="p-8">
              <EmptyState
                icon={<CalendarClock className="w-6 h-6" />}
                title="No reservations found"
                description="Book a table to reserve seating for upcoming guests."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-[#F8F8F8] dark:bg-[#161616] text-neutral-500">
                    <th className="py-3 px-4 font-semibold">Guest</th>
                    <th className="py-3 px-4 font-semibold">Table</th>
                    <th className="py-3 px-4 font-semibold">Party Size</th>
                    <th className="py-3 px-4 font-semibold">Time</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
                  {filteredReservations.map((r) => (
                    <tr key={r.id} className="hover:bg-neutral-50/70 dark:hover:bg-[#161616]">
                      <td className="py-3.5 px-4">
                        <p className="font-bold text-[#0A0A0A] dark:text-white">{r.guestName}</p>
                        <p className="text-[11px] text-neutral-500 font-mono-tabular">
                          {r.guestPhone}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 font-semibold">
                        {r.tableNumber} · <span className="text-neutral-500 font-normal">{r.area}</span>
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular">{r.partySize} Guests</td>
                      <td className="py-3.5 px-4 font-mono-tabular">{r.reservedTime}</td>
                      <td className="py-3.5 px-4">
                        <StatusTag tone={resTone(r.status)} label={r.status} />
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        {r.status === 'CONFIRMED' ? (
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={() => void updateReservationStatus(r.id, 'SEATED')}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Seat</span>
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void updateReservationStatus(r.id, 'CANCELLED')}
                            >
                              <XCircle className="w-3.5 h-3.5 text-red-500" />
                              <span>Cancel</span>
                            </Button>
                          </div>
                        ) : (
                          <span className="text-neutral-400">Completed</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'customers' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {loadingCustomers ? (
            <Card className="p-8 col-span-full text-center text-xs text-neutral-500">
              Loading guest profiles...
            </Card>
          ) : filteredCustomers.length === 0 ? (
            <Card className="p-8 col-span-full">
              <EmptyState
                icon={<Users className="w-6 h-6" />}
                title="No matching guests"
                description="Add a guest profile or create a table reservation."
              />
            </Card>
          ) : (
            filteredCustomers.map((c) => (
              <Card key={c.id} className="p-5 flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-bold font-display text-[#0A0A0A] dark:text-white">
                      {c.name}
                    </h3>
                    <StatusTag
                      tone="orange"
                      label={`${c.reservationCount + c.orderCount} visits`}
                    />
                  </div>
                  <div className="space-y-1 text-xs text-neutral-500 dark:text-neutral-400">
                    {c.phone && (
                      <p className="flex items-center gap-1.5 font-mono-tabular">
                        <Phone className="w-3.5 h-3.5 text-[#FF6B00]" />
                        <span>{c.phone}</span>
                      </p>
                    )}
                    {c.email && (
                      <p className="flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5 text-[#FF6B00]" />
                        <span className="truncate">{c.email}</span>
                      </p>
                    )}
                  </div>
                  {c.notes && (
                    <p className="text-xs text-neutral-600 dark:text-neutral-300 bg-[#F8F8F8] dark:bg-[#1C1C1C] p-2.5 rounded-xl">
                      {c.notes}
                    </p>
                  )}
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* Book Reservation Modal */}
      <ModalDialog
        open={resModalOpen}
        onClose={() => setResModalOpen(false)}
        title="Book Table Reservation"
      >
        <form onSubmit={handleBookReservation} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold mb-1">Table</label>
            <select
              value={resTableId}
              onChange={(e) => setResTableId(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
            >
              {tables.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.number} — {t.area} ({t.capacity} seats · {t.status})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Guest Name</label>
              <input
                required
                value={resGuestName}
                onChange={(e) => setResGuestName(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Phone</label>
              <input
                required
                value={resGuestPhone}
                onChange={(e) => setResGuestPhone(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Party Size</label>
              <input
                type="number"
                min={1}
                max={30}
                value={resPartySize}
                onChange={(e) => setResPartySize(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 font-mono-tabular"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Time</label>
              <input
                required
                value={resTime}
                onChange={(e) => setResTime(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setResModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={resBusy}>
              {resBusy ? 'Booking...' : 'Confirm Booking'}
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* Add Guest Modal */}
      <ModalDialog
        open={custModalOpen}
        onClose={() => setCustModalOpen(false)}
        title="Add Guest Profile"
      >
        <form onSubmit={handleCreateCustomer} className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold mb-1">Guest Full Name</label>
            <input
              required
              value={custName}
              onChange={(e) => setCustName(e.target.value)}
              placeholder="Sarah Mansoor"
              className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Phone</label>
              <input
                value={custPhone}
                onChange={(e) => setCustPhone(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Email (optional)</label>
              <input
                type="email"
                value={custEmail}
                onChange={(e) => setCustEmail(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold mb-1">Preferences / Notes</label>
            <textarea
              rows={2}
              value={custNotes}
              onChange={(e) => setCustNotes(e.target.value)}
              placeholder="Dietary preferences, VIP seating notes..."
              className="w-full p-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCustModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={custBusy}>
              {custBusy ? 'Saving...' : 'Save Guest'}
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
};
