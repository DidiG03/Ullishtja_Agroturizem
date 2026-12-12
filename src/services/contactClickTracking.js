// One click listener for every contact link on the site (floating WhatsApp
// button, contact section, FAQ, footer), so each tap is counted exactly once
// and no link can be left untracked.
//
// GA4 events: whatsapp_click, phone_call, get_directions, email_click.
// Mark them as key events in GA4 (Admin > Events) to see which traffic
// sources bring bookings.

import googleAdsService from './googleAdsService';

const LINK_TYPES = [
  { event: 'whatsapp_click', test: (href) => /^https?:\/\/(wa\.me|api\.whatsapp\.com|(www\.)?whatsapp\.com)\//i.test(href) },
  { event: 'phone_call', test: (href) => /^tel:/i.test(href) },
  { event: 'email_click', test: (href) => /^mailto:/i.test(href) },
  {
    event: 'get_directions',
    test: (href) => /^https?:\/\/(maps\.google\.[a-z.]+|maps\.apple\.com|(www\.)?google\.[a-z.]+\/maps|goo\.gl\/maps|maps\.app\.goo\.gl)/i.test(href),
  },
];

function linkPlacement(link) {
  if (link.closest('.floating-whatsapp')) return 'floating_button';
  if (link.closest('#events')) return 'events';
  if (link.closest('footer')) return 'footer';
  if (link.closest('nav')) return 'navigation';
  const section = link.closest('section[id], [id]');
  return section ? section.id : 'page';
}

function pageLanguage() {
  const lang = (document.documentElement.lang || '').toLowerCase();
  if (lang.startsWith('en')) return 'en';
  if (lang.startsWith('it')) return 'it';
  return 'al';
}

function handleClick(event) {
  const link = event.target.closest && event.target.closest('a[href]');
  if (!link) return;

  // Links that open the booking form are counted when the form is sent.
  if (link.hasAttribute('data-opens-booking')) return;

  const href = link.getAttribute('href') || '';
  const type = LINK_TYPES.find(({ test }) => test(href));
  if (!type || typeof window.gtag !== 'function') return;

  window.gtag('event', type.event, {
    link_url: href.split('?')[0],
    link_location: linkPlacement(link),
    language: pageLanguage(),
    page_path: window.location.pathname,
  });

  if (type.event === 'phone_call') {
    googleAdsService.trackConversion(googleAdsService.conversions.phoneCall);
  } else if (type.event === 'get_directions') {
    googleAdsService.trackConversion(googleAdsService.conversions.getDirections);
  } else {
    googleAdsService.trackConversion(googleAdsService.conversions.contact);
  }
}

let installed = false;

export function installContactClickTracking() {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  document.addEventListener('click', handleClick, { capture: true });
}
