import type { Response } from 'express';
import type { Order, OutboxEventRecord, UserRole } from '../types/domain.ts';

interface AdminSseClient {
  id: string;
  userId: string;
  sessionId?: string;
  res: Response;
  role: UserRole;
  branchIds: string[];
  branchScoped: boolean;
  canReadFinance: boolean;
  connectedAtMs: number;
}

interface PublicSseClient {
  id: string;
  res: Response;
  connectedAtMs: number;
}

function stripFinanceFieldsFromOrderPayload(data: unknown): unknown {
  if (!data || typeof data !== 'object') return data;
  const clone = { ...(data as Record<string, unknown>) };
  delete clone.subtotal;
  delete clone.discount;
  delete clone.discountAmount;
  delete clone.deliveryFee;
  delete clone.bonusSpent;
  delete clone.total;
  delete clone.paymentSession;
  delete clone.promoCode;
  delete clone.operatorNote;
  if (Array.isArray(clone.items)) {
    clone.items = clone.items.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const itemClone = { ...(item as Record<string, unknown>) };
      delete itemClone.unitPrice;
      delete itemClone.totalPrice;
      return itemClone;
    });
  }
  return clone;
}

export function formatSseFrame(
  eventName: string,
  data: unknown,
  seq?: number,
): string {
  const idLine = typeof seq === 'number' && seq > 0 ? `id: ${seq}\n` : '';
  return `${idLine}event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
}

class SseHub {
  private clients = new Map<string, AdminSseClient>();
  private publicClients = new Map<string, PublicSseClient>();

  register(
    id: string,
    res: Response,
    role: UserRole,
    branchIds: string[],
    userId = 'unknown',
    sessionId?: string,
    options?: { branchScoped?: boolean; canReadFinance?: boolean },
  ): void {
    this.clients.set(id, {
      id,
      userId,
      sessionId,
      res,
      role,
      branchIds: [...branchIds],
      branchScoped: options?.branchScoped ?? role === 'BRANCH_MANAGER',
      canReadFinance: options?.canReadFinance ?? true,
      connectedAtMs: Date.now(),
    });
  }

  unregister(id: string): void {
    this.clients.delete(id);
  }

  registerPublic(id: string, res: Response): void {
    this.publicClients.set(id, { id, res, connectedAtMs: Date.now() });
  }

  unregisterPublic(id: string): void {
    this.publicClients.delete(id);
  }

  getClientCount(): number {
    return this.clients.size + this.publicClients.size;
  }

  getChannelCounts(): { admin: number; public: number } {
    return {
      admin: this.clients.size,
      public: this.publicClients.size,
    };
  }

  /**
   * Immediately terminates all active admin SSE streams belonging to `userId`
   * when their account is deactivated, session is revoked, or RBAC permissions change.
   */
  disconnectUser(userId: string, reason = 'permissions_or_session_changed'): number {
    let closedCount = 0;
    const frame = formatSseFrame('session_revoked', {
      reason,
      ts: Date.now(),
    });
    for (const [id, client] of this.clients.entries()) {
      if (client.userId !== userId) continue;
      this.clients.delete(id);
      closedCount += 1;
      try {
        client.res.write(frame);
        client.res.end();
      } catch {
        // stream already closed
      }
    }
    return closedCount;
  }

  /**
   * Immediately terminates active admin SSE streams bound to a specific server-side staff session.
   */
  disconnectSession(sessionId: string, reason = 'session_revoked'): number {
    let closedCount = 0;
    const frame = formatSseFrame('session_revoked', {
      reason,
      sessionId,
      ts: Date.now(),
    });
    for (const [id, client] of this.clients.entries()) {
      if (client.sessionId !== sessionId) continue;
      this.clients.delete(id);
      closedCount += 1;
      try {
        client.res.write(frame);
        client.res.end();
      } catch {
        // stream already closed
      }
    }
    return closedCount;
  }

  /**
   * Dispatches a durable Transactional Outbox event to the matching visibility channel
   * with strict monotonic cursor `id: <seq>`, RBAC branch isolation, and field-level projection.
   */
  publishOutboxEvent(event: OutboxEventRecord): void {
    if (event.visibility === 'internal') return;

    const fullFrame = formatSseFrame(event.eventType, event.payload, event.seq);

    if (event.visibility === 'public') {
      for (const [id, client] of this.publicClients.entries()) {
        try {
          client.res.write(fullFrame);
        } catch {
          this.publicClients.delete(id);
        }
      }
      return;
    }

    const isOrderEvent = event.eventType === 'order:created' || event.eventType === 'order:updated';
    const projectedFrame = isOrderEvent
      ? formatSseFrame(event.eventType, stripFinanceFieldsFromOrderPayload(event.payload), event.seq)
      : fullFrame;

    // visibility === 'admin'
    for (const [id, client] of this.clients.entries()) {
      if (
        event.branchId &&
        client.branchScoped &&
        !client.branchIds.includes(event.branchId)
      ) {
        continue;
      }
      try {
        client.res.write(isOrderEvent && !client.canReadFinance ? projectedFrame : fullFrame);
      } catch {
        this.clients.delete(id);
      }
    }
  }

  broadcastOrder(
    eventName: 'order:created' | 'order:updated',
    order: Order,
    seq?: number,
  ): void {
    const fullPayload = formatSseFrame(eventName, order, seq);
    const projectedPayload = formatSseFrame(eventName, stripFinanceFieldsFromOrderPayload(order), seq);
    for (const [id, client] of this.clients.entries()) {
      if (client.branchScoped && !client.branchIds.includes(order.branchId)) {
        continue;
      }
      try {
        client.res.write(client.canReadFinance ? fullPayload : projectedPayload);
      } catch {
        this.clients.delete(id);
      }
    }
  }

  broadcastEvent(
    eventName:
      | 'catalog:updated'
      | 'branches:updated'
      | 'settings:updated'
      | 'icons:updated'
      | 'telegram:updated'
      | 'customers:updated'
      | 'templates:updated',
    data: Record<string, unknown>,
    seq?: number,
  ): void {
    const payload = formatSseFrame(eventName, data, seq);
    const scopedBranchId = typeof data.branchId === 'string' ? data.branchId : null;
    for (const [id, client] of this.clients.entries()) {
      if (
        scopedBranchId &&
        client.branchScoped &&
        !client.branchIds.includes(scopedBranchId)
      ) {
        continue;
      }
      try {
        client.res.write(payload);
      } catch {
        this.clients.delete(id);
      }
    }
  }

  broadcastPublicEvent(
    eventName: 'icons:updated' | 'storefront:updated' | 'templates:updated',
    data: Record<string, unknown>,
    seq?: number,
  ): void {
    const payload = formatSseFrame(eventName, data, seq);
    for (const [id, client] of this.publicClients.entries()) {
      try {
        client.res.write(payload);
      } catch {
        this.publicClients.delete(id);
      }
    }
  }
}

export const sseHub = new SseHub();
