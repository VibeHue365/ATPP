import React, { useEffect } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../features/auth/hooks/useAuth';
import { ROUTES } from '../config/routes';
import { adminSiteBrowsing } from '../features/auth/utils/adminSiteBrowsing';
import { LandingHeader } from '../features/landing/components/LandingHeader';
import { LandingFooter } from '../features/landing/components/LandingFooter';

export const MainLayout: React.FC = () => {
  const { isAuthenticated, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isChatPage = location.pathname === ROUTES.CHAT;


  // Redirect to onboarding if user is logged in but hasn't completed onboarding
  // Also redirect Admin to Admin Dashboard automatically if they access customer layouts
  useEffect(() => {
    if (isAuthenticated && user) {
      const isAdmin = user.roles?.includes('ADMIN') || user.roles?.includes('admin');
      if (isAdmin) {
        // Admins go back to the dashboard unless they chose "Trở về trang chủ" in the admin sidebar.
        if (!adminSiteBrowsing.isAllowed()) {
          navigate(ROUTES.ADMIN_DASHBOARD, { replace: true });
        }
        return;
      }
      if (user.hasCompletedOnboarding === false && location.pathname !== ROUTES.ONBOARDING) {
        navigate(ROUTES.ONBOARDING);
      }
    }
  }, [isAuthenticated, user, location.pathname, navigate]);
  return (
    <div className={`vh-main-layout ${isChatPage ? 'vh-main-layout--chat' : ''}`}>
      <LandingHeader />

      {/* Page Content */}
      <main className={`vh-content lume-main ${isChatPage ? 'vh-content--chat' : ''}`}>
        <Outlet />
      </main>

      {/* Same footer as the landing page so every customer page ends the same way. */}
      {!isChatPage && <LandingFooter />}
    </div>
  );
};

export default MainLayout;
