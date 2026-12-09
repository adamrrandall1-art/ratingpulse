export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

import React from 'react';
import { requireAdminPage } from '@/lib/admin-auth';
import { loadAdminDashboardData } from '@/lib/admin-data';
import AdminConsoleClient from '@/components/admin/AdminConsoleClient';

export default async function AdminPage() {
  const admin = await requireAdminPage();
  const data = await loadAdminDashboardData();

  return (
    <AdminConsoleClient
      adminEmail={admin.email || ''}
      adminUserId={admin.userId || ''}
      initialMetrics={data.metrics}
      initialAccounts={data.accounts}
      initialFeedback={data.feedback}
    />
  );
}
