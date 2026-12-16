import React, { useEffect, useRef } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { Loading } from "../components/feedback/Loading";
import { useToast } from "../components/feedback/Toast";
import { useAuth } from "../features/auth/hooks/useAuth";
import { ROUTES } from "../config/routes";

export interface ProtectedRouteProps {
  allowedRoles?: string[];
  deniedRedirectTo?: string;
  deniedMessage?: string;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({
  allowedRoles,
  deniedRedirectTo = ROUTES.LANDING,
  deniedMessage = "Bạn không có quyền truy cập trang này.",
}) => {
  const { isAuthenticated, isLoading, user } = useAuth();
  const location = useLocation();
  const toast = useToast();
  const notifiedRef = useRef(false);

  const normalizedAllowed = (allowedRoles || []).map((role) => role.toUpperCase());
  const userRoles = (user?.roles || []).map((role) => role.toUpperCase());
  const isRoleDenied =
    !isLoading &&
    isAuthenticated &&
    normalizedAllowed.length > 0 &&
    !normalizedAllowed.some((role) => userRoles.includes(role));

  useEffect(() => {
    if (isRoleDenied && !notifiedRef.current) {
      notifiedRef.current = true;
      toast.error(deniedMessage);
    }
    if (!isRoleDenied) {
      notifiedRef.current = false;
    }
  }, [isRoleDenied, deniedMessage, toast]);

  if (isLoading) {
    return <Loading fullScreen message="Đang tải dữ liệu phiên làm việc..." />;
  }

  if (!isAuthenticated) {
    return <Navigate to={ROUTES.LOGIN} state={{ from: location }} replace />;
  }

  if (isRoleDenied) {
    return <Navigate to={deniedRedirectTo} replace />;
  }

  return <Outlet />;
};

export default ProtectedRoute;
