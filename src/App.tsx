import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './hooks/useAuth';
import { ThemeProvider } from './hooks/useTheme';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AppShell } from './components/AppShell';
import { MandatoryUpdateGate } from './components/MandatoryUpdateGate';
import { LaunchExperience } from './components/LaunchExperience';

import { WelcomeLoginPage } from './pages/WelcomeLoginPage';
import { AuthCallbackPage } from './pages/AuthCallbackPage';
import { RegisterPage } from './pages/RegisterPage';
import { PendingApprovalPage } from './pages/PendingApprovalPage';
import { HomeDashboardPage } from './pages/HomeDashboardPage';\nimport { EmployeeFeedPage } from './pages/EmployeeFeedPage';
import { MySchedulePage } from './pages/MySchedulePage';
import { ScheduleOfferFormPage } from './pages/ScheduleOfferFormPage';
import { MatchesPage } from './pages/MatchesPage';
import { OfferMarketplacePage } from './pages/OfferMarketplacePage';
import { MatchDetailsPage } from './pages/MatchDetailsPage';
import { DirectoryPage } from './pages/DirectoryPage';
import { ColleagueProfilePage } from './pages/ColleagueProfilePage';
import { MessagesPage } from './pages/MessagesPage';
import { ChatWindowPage } from './pages/ChatWindowPage';
import { AnnouncementsPage } from './pages/AnnouncementsPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SwapDetailsPage } from './pages/SwapDetailsPage';
import { SwapHistoryPage } from './pages/SwapHistoryPage';
import { ProfileSettingsPage } from './pages/ProfileSettingsPage';
import { NotificationSettingsPage } from './pages/NotificationSettingsPage';
import { AttendancePage } from './pages/AttendancePage';
import { FavoritesPage } from './pages/FavoritesPage';
import { TeamManagementPage } from './pages/management/TeamManagementPage';
import { InstallAppPage } from './pages/InstallAppPage';
import { AppPermissionsPage } from './pages/AppPermissionsPage';
import { PaySimulatorPage } from './pages/PaySimulatorPage';
import { CcmsImportPage } from './pages/CcmsImportPage';

import { OwnerSetupPage } from './pages/management/OwnerSetupPage';
import { ManagementDashboardPage } from './pages/management/ManagementDashboardPage';
import { EmployeeManagementPage } from './pages/management/EmployeeManagementPage';
import { ScheduleOverviewPage } from './pages/management/ScheduleOverviewPage';
import { SwapApprovalPage } from './pages/management/SwapApprovalPage';
import { AnnouncementComposerPage } from './pages/management/AnnouncementComposerPage';
import { AppConfigPage } from './pages/management/AppConfigPage';
import { AuditLogPage } from './pages/management/AuditLogPage';

function WithShell({ children, requireManagement = false, requireOwner = false }: { children: React.ReactNode; requireManagement?: boolean; requireOwner?: boolean }) {
  return (
    <ProtectedRoute requireManagement={requireManagement} requireOwner={requireOwner}>
      <AppShell>{children}</AppShell>
    </ProtectedRoute>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <MandatoryUpdateGate />
        <BrowserRouter>
          <LaunchExperience>
          <Routes>
            <Route path="/login" element={<WelcomeLoginPage />} />
            <Route path="/auth/callback" element={<AuthCallbackPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/pending" element={<PendingApprovalPage />} />
            <Route path="/setup-owner" element={<OwnerSetupPage />} />

            <Route path="/" element={<WithShell><HomeDashboardPage /></WithShell>} />\n            <Route path="/feed" element={<WithShell><EmployeeFeedPage /></WithShell>} />
            <Route path="/pay-simulator" element={<WithShell><PaySimulatorPage /></WithShell>} />
            <Route path="/pay-simulator/ccms-import" element={<WithShell><CcmsImportPage /></WithShell>} />
            <Route path="/schedule" element={<WithShell><MySchedulePage /></WithShell>} />
            <Route path="/schedule/new" element={<WithShell><ScheduleOfferFormPage /></WithShell>} />
            <Route path="/matches" element={<Navigate to="/offers?tab=matches" replace />} />
            <Route path="/offers" element={<WithShell><OfferMarketplacePage /></WithShell>} />
            <Route path="/matches/:id" element={<WithShell><MatchDetailsPage /></WithShell>} />
            <Route path="/directory" element={<WithShell><DirectoryPage /></WithShell>} />
            <Route path="/colleagues/:userId" element={<WithShell><ColleagueProfilePage /></WithShell>} />
            <Route path="/messages" element={<WithShell><MessagesPage /></WithShell>} />
            <Route path="/messages/:conversationId" element={<WithShell><ChatWindowPage /></WithShell>} />
            <Route path="/announcements" element={<WithShell><AnnouncementsPage /></WithShell>} />
            <Route path="/notifications" element={<WithShell><NotificationsPage /></WithShell>} />
            <Route path="/swaps" element={<WithShell><SwapHistoryPage /></WithShell>} />
            <Route path="/attendance" element={<WithShell><AttendancePage /></WithShell>} />
            <Route path="/favorites" element={<WithShell><FavoritesPage /></WithShell>} />
            <Route path="/teams" element={<WithShell><TeamManagementPage /></WithShell>} />
            <Route path="/swaps/:id" element={<WithShell><SwapDetailsPage /></WithShell>} />
            <Route path="/profile" element={<WithShell><ProfileSettingsPage /></WithShell>} />
            <Route path="/settings/notifications" element={<WithShell><NotificationSettingsPage /></WithShell>} />
            <Route path="/settings/permissions" element={<WithShell><AppPermissionsPage /></WithShell>} />
            <Route path="/install" element={<WithShell><InstallAppPage /></WithShell>} />

            <Route path="/management" element={<WithShell requireManagement><ManagementDashboardPage /></WithShell>} />
            <Route path="/management/teams" element={<WithShell requireManagement><TeamManagementPage /></WithShell>} />
            <Route path="/management/employees" element={<WithShell requireManagement><EmployeeManagementPage /></WithShell>} />
            <Route path="/management/schedules" element={<WithShell requireManagement><ScheduleOverviewPage /></WithShell>} />
            <Route path="/management/swaps" element={<WithShell requireManagement><SwapApprovalPage /></WithShell>} />
            <Route path="/management/announcements" element={<WithShell requireManagement><AnnouncementComposerPage /></WithShell>} />
            <Route path="/management/config" element={<WithShell requireOwner><AppConfigPage /></WithShell>} />
            <Route path="/management/audit-log" element={<WithShell requireManagement><AuditLogPage /></WithShell>} />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </LaunchExperience>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}
