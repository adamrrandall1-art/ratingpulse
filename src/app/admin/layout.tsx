export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

import React from 'react';
import { requireAdminPage } from '@/lib/admin-auth';

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Strictly enforce server-side admin role verification before rendering any admin content
  await requireAdminPage();

  return <>{children}</>;
}
