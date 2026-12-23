import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './providers';
import AppShell from '../components/layout/AppShell';
import LandingPage       from '../pages/LandingPage';
import LoginPage         from '../pages/LoginPage';
import RegisterPage      from '../pages/RegisterPage';
import ForgotPasswordPage from '../pages/ForgotPasswordPage';
import DashboardPage     from '../pages/DashboardPage';
import ExamPage          from '../pages/ExamPage';
import SheetReviewPage   from '../pages/SheetReviewPage';
import QuickGradePage    from '../pages/QuickGradePage';
import SettingsPage      from '../pages/SettingsPage';
import OmrDebugPage      from '../pages/OmrDebugPage';
import ResultsPage       from '../pages/ResultsPage';
import ReviewErrorsPage  from '../pages/ReviewErrorsPage';
import AnswerKeyPage     from '../pages/AnswerKeyPage';
import TemplatePage      from '../pages/TemplatePage';
import TemplateBuilderPage from '../pages/TemplateBuilderPage';
import TemplateCoordinatePage from '../pages/TemplateCoordinatePage';
import AnalyticsPage     from '../pages/AnalyticsPage';
import ExcelPreviewPage  from '../pages/ExcelPreviewPage';
import QuestionBankPage  from '../pages/QuestionBankPage';
import ExamPapersPage    from '../pages/ExamPapersPage';
import ExamHubPage       from '../pages/ExamHubPage';
import QrAnswerPage      from '../pages/QrAnswerPage';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, userStateReady } = useAuth();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  // Wait for this account's saved answer keys to be restored from the server
  // (see services/userStateSync.ts) — pages read them on mount.
  if (!userStateReady) {
    return <div style={{ padding: 40, textAlign: 'center', color: '#9CA3AF', fontSize: 14 }}>Đang tải dữ liệu…</div>;
  }
  return <>{children}</>;
}

// Template phiếu: every account that grades (2026-12-22; before: admin only).
// The API refuses viewers too; redirecting here avoids a page full of errors.
function RequireEditor({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.role === 'viewer') return <Navigate to="/app" replace />;
  return <>{children}</>;
}

// The manual coordinate screen is only for sheets the simple page can't do
// (?manual=1) and for saved templates it can't open; old links go to the new page.
function Coordinate() {
  const { search } = useLocation();
  return search ? <TemplateCoordinatePage /> : <Navigate to="/app/templates/new" replace />;
}

// /app/qr?k=… — the link in mã QR made before the public /qr page existed
function OldQrLink() {
  return <Navigate to={`/qr${useLocation().search}`} replace />;
}

// On a phone the kỳ thi list is the home screen (like QM's Danh sách chấm);
// the Dashboard stays reachable from "Thêm", which links here with { dash: true }.
function Home() {
  const location = useLocation();
  const wantDash = (location.state as { dash?: boolean } | null)?.dash;
  if (!wantDash && window.matchMedia('(max-width: 768px)').matches) return <Navigate to="/app/exams" replace />;
  return <DashboardPage />;
}

export default function AppRoutes() {
  return (
    <Routes>
      {/* ── Public routes ── */}
      <Route path="/"      element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register"        element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      {/* mã QR đáp án opened by any phone / iPad Camera — no login */}
      <Route path="/qr"              element={<QrAnswerPage />} />
      <Route path="/app/qr"          element={<OldQrLink />} />

      {/* ── Authenticated app at /app ── */}
      <Route
        path="/app"
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route index                  element={<Home />} />
        <Route path="exams"           element={<ExamPage />} />
        <Route path="exams/:id"       element={<ExamHubPage />} />
        <Route path="question-bank"   element={<QuestionBankPage />} />
        <Route path="exam-papers"     element={<ExamPapersPage />} />
        <Route path="upload"          element={<SheetReviewPage />} />
        <Route path="quick-grade"     element={<QuickGradePage />} />
        <Route path="results"         element={<ResultsPage />} />
        <Route path="review-errors"   element={<ReviewErrorsPage />} />
        <Route path="answer-key"      element={<AnswerKeyPage />} />
        <Route path="templates"       element={<RequireEditor><TemplatePage /></RequireEditor>} />
        <Route path="templates/new"   element={<RequireEditor><TemplateBuilderPage /></RequireEditor>} />
        <Route path="template-coordinate" element={<RequireEditor><Coordinate /></RequireEditor>} />
        <Route path="ocr-qr"               element={<Navigate to="/app/template-coordinate" replace />} />
        <Route path="analytics"       element={<AnalyticsPage />} />
        <Route path="excel-preview"   element={<ExcelPreviewPage />} />
        <Route path="settings"        element={<SettingsPage />} />
        <Route path="review"          element={<Navigate to="/app/upload" replace />} />
        <Route path="*"               element={<Navigate to="/app" replace />} />
      </Route>

      {/* ── Dev-only ── */}
      <Route path="/omr-debug" element={<AppShell />}>
        <Route index element={<OmrDebugPage />} />
      </Route>

      {/* Catch-all → Landing */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
