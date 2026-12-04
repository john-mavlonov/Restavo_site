import type { Response } from 'express';
import type { Order, UserRole } from '../types/domain.ts';

interface SseClient {
  id: string;
  res: Response;
  role: UserRole;
  branchIds: string[];
}

interface PublicSseClient {
  id: string;
  res: Response;
}

class SseHub {
  private clients = new Map<string, SseClient>();
  private publicClients = new Map<string, PublicSseClient>();

  register(id: string, res: Response, role: UserRole, branchIds: string[]): void {
    this.clients.set(id, { id, res, role, branchIds });
  }

  unregister(id: string): void {
    this.clients.delete(id);
  }

  registerPublic(id: string, res: Response): void {
    this.publicClients.set(id, { id, res });
  }

  unregisterPublic(id: string): void {
    this.publicClients.delete(id);
  }

  getClientCount(): number {
    return this.clients.size + this.publicClients.size;
  }

  broadcastOrder(eventName: 'order:created' | 'order:updated', order: Order): void {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(order)}\n\n`;
    for (const [id, client] of this.clients.entries()) {
      // Strictly isolate BRANCH_MANAGER streams to their assigned branches
      if (client.role === 'BRANCH_MANAGER' && !client.branchIds.includes(order.branchId)) {
        continue;
      }
      try {
        client.res.write(payload);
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
      | 'customers:updated',
    data: Record<string, unknown>,
  ): void {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    const scopedBranchId = typeof data.branchId === 'string' ? data.branchId : null;
    for (const [id, client] of this.clients.entries()) {
      if (
        eventName === 'telegram:updated' &&
        scopedBranchId &&
        client.role === 'BRANCH_MANAGER' &&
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
    eventName: 'icons:updated' | 'storefront:updated',
    data: Record<string, unknown>,
  ): void {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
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
