import { Navigate, Route, Routes } from "react-router-dom";
import { AppLayout } from "./components/AppLayout";
import { DocumentTitle } from "./components/DocumentTitle";
import { RequireAuth } from "./features/auth/RequireAuth";
import { DashboardPage } from "./pages/DashboardPage";
import { HistoryPage } from "./pages/HistoryPage";
import { HostGamePage } from "./pages/HostGamePage";
import { JoinPage } from "./pages/JoinPage";
import { GameReportPage } from "./pages/GameReportPage";
import { LoginPage } from "./pages/LoginPage";
import { PlayerReportPage } from "./pages/PlayerReportPage";
import { RegisterPage } from "./pages/RegisterPage";
import { StudioPage } from "./pages/StudioPage";

export function App() {
  return (
    <>
      <DocumentTitle />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/join" element={<JoinPage />} />
        <Route element={<RequireAuth />}>
          <Route path="/host/:gameId" element={<HostGamePage />} />
          <Route element={<AppLayout />}>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/quizzes/:id" element={<StudioPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/history/:gameId" element={<GameReportPage />} />
            <Route path="/history/:gameId/players/:playerId" element={<PlayerReportPage />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
