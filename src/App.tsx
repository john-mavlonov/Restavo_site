import React from 'react';
import { createTheme, MantineProvider } from '@mantine/core';
import { PlatformProvider, usePlatform } from './context/PlatformContext';
import { IconProvider } from './context/IconContext';
import { ToastViewport } from './components/ui/ToastViewport';
import { PublicStorefrontPage } from './components/storefront/PublicStorefrontPage';
import { AdminAuthScreen } from './components/auth/AdminAuthScreen';
import { AdminShell } from './components/layout/AdminShell';
import { QuickSearchModal } from './components/layout/QuickSearchModal';
import { StorefrontModal } from './components/storefront/StorefrontModal';
import { DashboardView } from './components/views/DashboardView';
import { OrdersBoardView } from './components/views/OrdersBoardView';
import { ReservationsView } from './components/views/ReservationsView';
import { ProductsView } from './components/views/ProductsView';
import { CategoriesView } from './components/views/CategoriesView';
import { ModifiersView } from './components/views/ModifiersView';
import { MarketingView } from './components/views/MarketingView';
import { AnalyticsView } from './components/views/AnalyticsView';
import { StorefrontDesignView } from './components/views/StorefrontDesignView';
import { IconsManagerView } from './components/views/IconsManagerView';
import { PagesView } from './components/views/PagesView';
import { BranchesView } from './components/views/BranchesView';
import { TeamView } from './components/views/TeamView';
import { SettingsView } from './components/views/SettingsView';
import { IntegrationsView } from './components/views/IntegrationsView';
import { SuperAdminView } from './components/views/SuperAdminView';
import { SiteJournalView } from './components/views/SiteJournalView';

const mantineTheme = createTheme({
  fontFamily: '"Onest", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  fontFamilyMonospace: '"JetBrains Mono", monospace',
  primaryColor: 'indigo',
  defaultRadius: 'md',
});

function AdminWorkspaceRouter() {
  const { appRoute, authUser, isHydratingAdmin, activeSection, effectiveRole, adminTheme } = usePlatform();

  return (
    <MantineProvider theme={mantineTheme} forceColorScheme={adminTheme.mode}>
      <ToastViewport />

      {appRoute === 'storefront' ? (
        <PublicStorefrontPage />
      ) : !authUser ? (
        <AdminAuthScreen />
      ) : (
        <>
          <AdminShell>
            {isHydratingAdmin ? (
              <div className="space-y-4 py-6">
                <div className="h-8 w-64 animate-pulse rounded-xl" style={{ backgroundColor: 'var(--restavo-section)' }} />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  {[1, 2, 3, 4].map((n) => (
                    <div
                      key={n}
                      className="h-28 animate-pulse rounded-2xl"
                      style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)' }}
                    />
                  ))}
                </div>
              </div>
            ) : (
              <>
                {activeSection === 'dashboard' && <DashboardView />}
                {activeSection === 'orders' && <OrdersBoardView />}
                {activeSection === 'reservations' && <ReservationsView />}
                {activeSection === 'products' && <ProductsView />}
                {activeSection === 'categories' && <CategoriesView />}
                {activeSection === 'modifiers' && <ModifiersView />}
                {activeSection === 'marketing' && <MarketingView />}
                {activeSection === 'analytics' && <AnalyticsView />}
                {activeSection === 'design' && <StorefrontDesignView />}
                {activeSection === 'icons' && <IconsManagerView />}
                {activeSection === 'pages' && <PagesView />}
                {activeSection === 'branches' && <BranchesView />}
                {activeSection === 'team' && <TeamView />}
                {activeSection === 'settings' && <SettingsView />}
                {activeSection === 'integrations' && effectiveRole === 'SUPER_ADMIN' && <IntegrationsView />}
                {activeSection === 'superadmin' && effectiveRole === 'SUPER_ADMIN' && <SuperAdminView />}
                {activeSection === 'journal' && effectiveRole === 'SUPER_ADMIN' && <SiteJournalView />}
              </>
            )}
          </AdminShell>
          <QuickSearchModal />
          <StorefrontModal />
        </>
      )}
    </MantineProvider>
  );
}

export default function App() {
  return (
    <IconProvider>
      <PlatformProvider>
        <AdminWorkspaceRouter />
      </PlatformProvider>
    </IconProvider>
  );
}
