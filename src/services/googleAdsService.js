// Google Ads Conversion Tracking Service for Ullishtja Agroturizem

class GoogleAdsService {
  constructor() {
    this.adsId = 'AW-17442877024';
    this.initialized = false;

    // Conversion IDs from Google Ads
    this.conversions = {
      getDirections: 'AW-17442877024/SWLiC06_u4EbODctP1A',
      phoneCall: 'AW-17442877024/5cBuCOq0tr8bEODctP1A',
      // No Google Ads conversion exists yet for reservations, WhatsApp/email
      // contact or menu downloads: add its label here once one is created.
      reservation: null,
      contact: null,
      menuDownload: null,
    };
  }

  isGtagReady() {
    return typeof window !== 'undefined' && typeof window.gtag === 'function';
  }

  // Generic conversion tracking method
  trackConversion(conversionId, conversionValue = null, currency = 'EUR') {
    if (!conversionId || !this.isGtagReady()) {
      return;
    }

    try {
      const conversionData = {
        send_to: conversionId
      };

      // Add value if provided (useful for reservation tracking)
      if (conversionValue) {
        conversionData.value = conversionValue;
        conversionData.currency = currency;
      }

      window.gtag('event', 'conversion', conversionData);
    } catch (error) {
      console.error('Error tracking Google Ads conversion:', error);
    }
  }

  // Specific conversion tracking methods
  
  // Track when someone makes a reservation (high value conversion)
  trackReservation(guestCount = null, estimatedValue = null) {
    // Estimate value based on average spend per person (adjust as needed)
    const avgSpendPerPerson = 25; // EUR
    const value = estimatedValue || (guestCount ? guestCount * avgSpendPerPerson : 50);
    
    this.trackConversion(this.conversions.reservation, value);
    
    // Also track as a custom event for additional insights
    if (this.isGtagReady()) {
      window.gtag('event', 'reservation_made', {
        event_category: 'Restaurant',
        event_label: 'Table Reservation',
        value: value,
        guests: guestCount
      });
    }
  }

  // Track menu downloads
  trackMenuDownload(menuType = 'complete') {
    this.trackConversion(this.conversions.menuDownload);
    
    if (this.isGtagReady()) {
      window.gtag('event', 'menu_download', {
        event_category: 'Engagement',
        event_label: `Menu Download - ${menuType}`
      });
    }
  }

  // Track high engagement actions
  trackEngagement(action, category = 'Engagement') {
    if (!this.isGtagReady()) return;

    window.gtag('event', action, {
      event_category: category,
      event_label: action
    });
  }

  // Helper method to check if Google Ads is loaded
  isGoogleAdsLoaded() {
    return this.isGtagReady();
  }

  // Initialize enhanced tracking (call after gtag is loaded)
  initialize() {
    if (this.initialized) {
      return;
    }

    if (!this.isGtagReady()) {
      return;
    }

    this.initialized = true;
  }
}

// Export singleton instance
const googleAdsService = new GoogleAdsService();
export default googleAdsService;