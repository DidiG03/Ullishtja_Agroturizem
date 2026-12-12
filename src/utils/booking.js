// Opens the booking form (components/BookingSheet) from anywhere on the site.

export const OPEN_BOOKING_EVENT = 'ullishtja:open-booking';
export const WHATSAPP_NUMBER = '355684090405';

// Opening hours, every day (see seo/seo.js): last table 30 minutes before close.
export const OPENS_AT = 11 * 60;
export const LAST_SEATING = 21 * 60 + 30;
export const SLOT_MINUTES = 30;
export const MAX_GUESTS = 20;

export function openBooking(source = 'page') {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OPEN_BOOKING_EVENT, { detail: { source } }));
}

// Click handler for a link that opens the form instead of following its href
// (the href stays as the fallback when JavaScript is off).
export function openBookingFromLink(source) {
  return (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.button > 0) {
      return;
    }
    event.preventDefault();
    openBooking(source);
  };
}

export function whatsappUrl(message) {
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
}
