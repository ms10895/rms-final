import type { KitchenTicket, MenuItem, Order, RestaurantTable } from '../types/rms';

export type KitchenEtaState = 'QUEUED' | 'COOKING' | 'DELAYED' | 'READY' | 'SERVED';

export interface TicketTimingSummary {
  ticket: KitchenTicket;
  state: KitchenEtaState;
  targetPrepMinutes: number;
  elapsedSec: number;
  remainingSec: number;
  countdownLabel: string;
}

export interface TableKitchenTiming {
  state: KitchenEtaState;
  label: string;
  secondaryLabel?: string;
  remainingSec: number | null;
  targetPrepMinutes: number | null;
  activeTicketCount: number;
  readyTicketCount: number;
  hasDelayedTicket: boolean;
  ticketTimings: TicketTimingSummary[];
}

export function formatMinutesSeconds(totalSeconds: number): string {
  const abs = Math.max(0, Math.round(Math.abs(totalSeconds)));
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function getTicketElapsedSeconds(
  ticket: KitchenTicket,
  nowMs: number,
  syncedAtMs: number
): number {
  if (ticket.status !== 'PREPARING') return ticket.elapsedMinutes * 60;
  if (ticket.prepStartedAtMs) {
    return Math.max(0, Math.floor((nowMs - ticket.prepStartedAtMs) / 1000));
  }
  return Math.max(
    0,
    ticket.elapsedMinutes * 60 + Math.floor(Math.max(0, nowMs - syncedAtMs) / 1000)
  );
}

function resolveItemPrepMinutes(
  item: KitchenTicket['items'][number],
  order: Order | undefined,
  menuItems: MenuItem[]
): number {
  if (typeof item.prepMinutes === 'number' && item.prepMinutes > 0) {
    return item.prepMinutes;
  }
  const orderItem = order?.items.find((oi) => oi.id === item.id);
  if (orderItem) {
    const matchedById = menuItems.find((m) => m.id === orderItem.menuItemId);
    if (matchedById?.prepMinutes) return matchedById.prepMinutes;
  }
  const matchedByName = menuItems.find((m) => m.name === item.name);
  if (matchedByName?.prepMinutes) return matchedByName.prepMinutes;
  return 12;
}

export function computeTicketTiming(
  ticket: KitchenTicket,
  order: Order | undefined,
  menuItems: MenuItem[],
  nowMs: number,
  syncedAtMs: number
): TicketTimingSummary {
  const unreadyItems = ticket.items.filter((it) => !it.ready);
  const relevantItems = unreadyItems.length > 0 ? unreadyItems : ticket.items;

  const targetPrepMinutes =
    relevantItems.length > 0
      ? Math.max(
          ...relevantItems.map((it) => resolveItemPrepMinutes(it, order, menuItems))
        )
      : 12;

  if (ticket.status === 'SERVED') {
    return {
      ticket,
      state: 'SERVED',
      targetPrepMinutes,
      elapsedSec: 0,
      remainingSec: 0,
      countdownLabel: 'Served',
    };
  }

  if (ticket.status === 'READY') {
    return {
      ticket,
      state: 'READY',
      targetPrepMinutes,
      elapsedSec: 0,
      remainingSec: 0,
      countdownLabel: 'Ready to serve',
    };
  }

  // Kitchen countdown starts ONLY once a kitchen member clicks "Start Prep" (status -> PREPARING)
  if (ticket.status === 'NEW' || ticket.status === 'ACCEPTED') {
    return {
      ticket,
      state: 'QUEUED',
      targetPrepMinutes,
      elapsedSec: 0,
      remainingSec: targetPrepMinutes * 60,
      countdownLabel: `Waiting prep · ${targetPrepMinutes}m`,
    };
  }

  // Status is PREPARING: count elapsed time from prepStartedAtMs (Start Prep click), or fallback to elapsedMinutes
  const elapsedSec = getTicketElapsedSeconds(ticket, nowMs, syncedAtMs);

  const remainingSec = targetPrepMinutes * 60 - elapsedSec;

  if (remainingSec <= 0) {
    return {
      ticket,
      state: 'DELAYED',
      targetPrepMinutes,
      elapsedSec,
      remainingSec,
      countdownLabel: `Overdue +${formatMinutesSeconds(Math.abs(remainingSec))}`,
    };
  }

  return {
    ticket,
    state: 'COOKING',
    targetPrepMinutes,
    elapsedSec,
    remainingSec,
    countdownLabel: `${formatMinutesSeconds(remainingSec)} left`,
  };
}

export function computeTableKitchenTiming(
  table: RestaurantTable,
  order: Order | undefined,
  kitchenTickets: KitchenTicket[],
  menuItems: MenuItem[],
  nowMs: number,
  syncedAtMs: number
): TableKitchenTiming | null {
  const targetOrderId = order?.id ?? table.activeOrderId;
  if (!targetOrderId) return null;
  const relatedTickets = kitchenTickets.filter((kt) => kt.orderId === targetOrderId);

  if (relatedTickets.length === 0) return null;

  const ticketTimings = relatedTickets.map((kt) =>
    computeTicketTiming(kt, order, menuItems, nowMs, syncedAtMs)
  );

  const unserved = ticketTimings.filter((t) => t.state !== 'SERVED');
  if (unserved.length === 0) {
    return {
      state: 'SERVED',
      label: 'All served',
      remainingSec: 0,
      targetPrepMinutes: null,
      activeTicketCount: 0,
      readyTicketCount: 0,
      hasDelayedTicket: false,
      ticketTimings,
    };
  }

  const readyTickets = unserved.filter((t) => t.state === 'READY');
  const queuedTickets = unserved.filter((t) => t.state === 'QUEUED');
  const inKitchen = unserved.filter((t) => t.state === 'COOKING' || t.state === 'DELAYED');

  if (inKitchen.length === 0) {
    if (queuedTickets.length > 0) {
      const longestQueued = queuedTickets.reduce((prev, curr) =>
        curr.targetPrepMinutes > prev.targetPrepMinutes ? curr : prev
      );
      return {
        state: 'QUEUED',
        label: `Pending prep · ${longestQueued.targetPrepMinutes}m`,
        secondaryLabel:
          readyTickets.length > 0 ? `${readyTickets.length} KOT ready` : undefined,
        remainingSec: longestQueued.remainingSec,
        targetPrepMinutes: longestQueued.targetPrepMinutes,
        activeTicketCount: unserved.length,
        readyTicketCount: readyTickets.length,
        hasDelayedTicket: false,
        ticketTimings,
      };
    }

    return {
      state: 'READY',
      label: 'Ready to serve',
      secondaryLabel: `${readyTickets.length} KOT ready`,
      remainingSec: 0,
      targetPrepMinutes: null,
      activeTicketCount: readyTickets.length,
      readyTicketCount: readyTickets.length,
      hasDelayedTicket: false,
      ticketTimings,
    };
  }

  const cooking = inKitchen.filter((t) => t.state === 'COOKING');
  const delayed = inKitchen.filter((t) => t.state === 'DELAYED');

  if (cooking.length === 0) {
    const mostDelayed = delayed.reduce((prev, curr) =>
      curr.remainingSec < prev.remainingSec ? curr : prev
    );
    return {
      state: 'DELAYED',
      label: mostDelayed.countdownLabel,
      secondaryLabel:
        readyTickets.length > 0 ? `${readyTickets.length} KOT ready` : undefined,
      remainingSec: mostDelayed.remainingSec,
      targetPrepMinutes: mostDelayed.targetPrepMinutes,
      activeTicketCount: unserved.length,
      readyTicketCount: readyTickets.length,
      hasDelayedTicket: true,
      ticketTimings,
    };
  }

  const longestCooking = cooking.reduce((prev, curr) =>
    curr.remainingSec > prev.remainingSec ? curr : prev
  );

  return {
    state: 'COOKING',
    label: longestCooking.countdownLabel,
    secondaryLabel:
      delayed.length > 0
        ? `${delayed.length} delayed`
        : readyTickets.length > 0
          ? `${readyTickets.length} KOT ready`
          : undefined,
    remainingSec: longestCooking.remainingSec,
    targetPrepMinutes: longestCooking.targetPrepMinutes,
    activeTicketCount: unserved.length,
    readyTicketCount: readyTickets.length,
    hasDelayedTicket: delayed.length > 0,
    ticketTimings,
  };
}
