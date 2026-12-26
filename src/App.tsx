import React from 'react';
import { createTheme, MantineProvider } from '@mantine/core';
import { PlatformProvider, usePlatform } from './context/PlatformContext';
import { UnsavedChangesProvider } from './context/UnsavedChangesContext';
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
import { CatalogMerchandisingHub } from './components/views/CatalogMerchandisingHub';
import { CategoriesView } from './components/views/CategoriesView';
import { ModifiersView } from './components/views/ModifiersView';
import { MarketingView } from './components/views/MarketingView';
import { AnalyticsView } from './components/views/AnalyticsView';
import { StorefrontDesignView } from './components/views/StorefrontDesignView';
import { IconsManagerView } from './components/views/IconsManagerView';
import { PagesView } from './components/views/PagesView';
import { BranchesView } from './components/views/BranchesView';
import { BrandSiteView } from './components/views/BrandSiteView';
import { TeamView } from './components/views/TeamView';
import { SettingsView } from './components/views/SettingsView';
import { IntegrationsView } from './components/views/IntegrationsView';
import { SuperAdminView } from './components/views/SuperAdminView';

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
      ) : !authUser && isHydratingAdmin ? (
        <div
          className="flex min-h-screen items-center justify-center p-6"
          style={{ backgroundColor: 'var(--restavo-bg, #F6F5F0)', color: 'var(--restavo-heading, #171717)' }}
        >
          <div className="flex flex-col items-center gap-3 text-center">
            <div
              className="h-9 w-9 animate-spin rounded-full border-2 border-t-transparent"
              style={{ borderColor: 'var(--restavo-accent, #4F46E5)', borderTopColor: 'transparent' }}
            />
            <div className="text-xs font-medium opacity-75">Восстанавливаем сессию админки…</div>
          </div>
        </div>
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
                {activeSection === 'collections' && <CatalogMerchandisingHub activeTab="collections" />}
                {activeSection === 'recommendations' && <CatalogMerchandisingHub activeTab="recommendations" />}
                {activeSection === 'catalog_io' && <CatalogMerchandisingHub activeTab="import_export" />}
                {activeSection === 'marketing' && <MarketingView />}
                {activeSection === 'analytics' && <AnalyticsView />}
                {activeSection === 'design' && effectiveRole === 'SUPER_ADMIN' && <StorefrontDesignView />}
                {activeSection === 'icons' && effectiveRole === 'SUPER_ADMIN' && <IconsManagerView />}
                {activeSection === 'pages' && <PagesView />}
                {activeSection === 'branches' && <BranchesView />}
                {activeSection === 'brand_site' && <BrandSiteView />}
                {activeSection === 'team' && <TeamView />}
                {activeSection === 'settings' && <SettingsView />}
                {activeSection === 'integrations' && effectiveRole === 'SUPER_ADMIN' && <IntegrationsView />}
                {activeSection === 'superadmin' && effectiveRole === 'SUPER_ADMIN' && <SuperAdminView />}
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
      <UnsavedChangesProvider>
        <PlatformProvider>
          <AdminWorkspaceRouter />
        </PlatformProvider>
      </UnsavedChangesProvider>
    </IconProvider>
  );
}
