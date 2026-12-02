'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { captureUtmParams } from '@/lib/utm';

/** Captures UTM params on initial load and client-side navigations. Renders nothing. */
export default function UtmCapture() {
  const pathname = usePathname();
  useEffect(() => {
    captureUtmParams();
  }, [pathname]);
  return null;
}
