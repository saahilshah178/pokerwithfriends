import type { ClientMessage, HostCommand } from '@pwf/shared';
import { send as connectionSend } from '../lib/connection';

type Interceptor = (message: ClientMessage) => boolean;

let interceptor: Interceptor | null = null;

/**
 * Dev fixtures have no server: the gallery installs an interceptor that shows
 * outgoing messages instead of sending them. Pass null to restore normal sending.
 */
export function setSendInterceptor(fn: Interceptor | null): void {
  interceptor = fn;
}

/** Send a message to the room (or to the dev interceptor). Returns false when not delivered. */
export function tableSend(message: ClientMessage): boolean {
  if (interceptor) return interceptor(message);
  return connectionSend(message);
}

export function tableSendHost(command: HostCommand): boolean {
  return tableSend({ type: 'host', ...command });
}
