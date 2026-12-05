import React, { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { ROUTES } from '../../config/routes';
import { useAuth } from '../../features/auth/hooks/useAuth';
import {
  RoleChatWorkspace,
  type RoleChatMode,
} from '../../features/chat/RoleChatWorkspace';

interface ChatPageProps {
  embedded?: boolean;
  mode?: RoleChatMode;
  initialRoomId?: string | null;
  onUnreadCountChange?: (count: number) => void;
  excludeProviderId?: string;
}

export const ChatPage: React.FC<ChatPageProps> = ({
  embedded = false,
  mode,
  initialRoomId,
  onUnreadCountChange,
  excludeProviderId,
}) => {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const normalizedRoles = (user?.roles || []).map((r) => String(r).toUpperCase());
  const isStaffOnly =
    normalizedRoles.includes('STAFF') &&
    !normalizedRoles.includes('PROVIDER') &&
    !normalizedRoles.includes('ADMIN');

  const resolvedMode: RoleChatMode =
    mode ??
    (normalizedRoles.includes('ADMIN')
      ? 'admin'
      : isStaffOnly
      ? 'staff'
      : normalizedRoles.includes('PROVIDER')
        ? 'provider'
        : 'customer');

  const stateActiveRoomId =
    (location.state as { activeRoomId?: string } | null)?.activeRoomId ?? null;
  const openSupportOnMount = Boolean(
    (location.state as { openSupport?: boolean } | null)?.openSupport,
  );
  const activeRoomId = initialRoomId ?? stateActiveRoomId;

  useEffect(() => {
    // Isolated STAFF accounts should never view chat inside Customer MainLayout chrome
    if (!embedded && isStaffOnly) {
      const params = new URLSearchParams();
      params.set('tab', 'chat');
      if (stateActiveRoomId) params.set('roomId', stateActiveRoomId);
      navigate(`${ROUTES.STAFF_PORTAL}?${params.toString()}`, { replace: true });
    }
  }, [embedded, isStaffOnly, navigate, stateActiveRoomId]);

  if (!embedded && isStaffOnly) {
    return null;
  }

  return (
    <div className={embedded ? 'chat-page-embedded' : 'chat-page-shell'}>
      {!embedded && (
        <button
          type="button"
          className="chat-page-back"
          onClick={() => navigate(-1)}
        >
          <ArrowLeft size={16} />
          <span>Quay lại</span>
        </button>
      )}
      <RoleChatWorkspace
        mode={resolvedMode}
        embedded={embedded}
        initialRoomId={activeRoomId}
        openSupportOnMount={openSupportOnMount}
        excludeProviderId={excludeProviderId}
        onUnreadCountChange={onUnreadCountChange}
      />
    </div>
  );
};

export default ChatPage;
