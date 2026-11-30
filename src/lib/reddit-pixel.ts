declare global {
  interface Window {
    rdt?: ((action: string, ...args: any[]) => void) & {
      callQueue?: any[];
      sendEvent?: (...args: any[]) => void;
      [key: string]: any;
    };
  }
}

/**
 * Safe client-side helper to track Reddit Ads Pixel conversion events.
 * Checks for window and window.rdt before firing to prevent runtime errors.
 */
export function trackRedditEvent(
  eventName: 'PageVisit' | 'SignUp' | 'Lead' | 'Purchase',
  params?: Record<string, unknown>
): void {
  if (typeof window !== 'undefined' && typeof window.rdt === 'function') {
    try {
      if (params && Object.keys(params).length > 0) {
        window.rdt('track', eventName, params);
      } else {
        window.rdt('track', eventName);
      }
    } catch (err) {
      console.warn('[RedditPixel] Error tracking event:', eventName, err);
    }
  }
}
