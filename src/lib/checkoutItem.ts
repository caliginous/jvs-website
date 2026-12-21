import type { EventProduct } from './types';

export interface CheckoutItem {
  id: string;
  name: string;
  price: string;
  quantity: number;
  eventDate: string;
  eventVenue: string;
}

/** Pure, client-safe converter with no Apollo / wpClient dependency. */
export function convertEventToCheckoutItem(
  event: EventProduct,
  quantity: number,
): CheckoutItem {
  return {
    id: event.id,
    name: event.name,
    price: event.price,
    quantity,
    eventDate: event.eventDate,
    eventVenue: event.eventVenue,
  };
}
