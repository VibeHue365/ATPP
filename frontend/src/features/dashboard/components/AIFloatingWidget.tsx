import React, { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { MessageCircle } from 'lucide-react';
import { useAuth } from '../../auth/hooks/useAuth';
import { AIChatBot } from './AIChatBot';
import '../../../pages/LandingPage.css';

export const AIFloatingWidget: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const location = useLocation();
  const { user } = useAuth();

  const userKey = user?.id || (user as { _id?: string } | null)?._id || 'guest';
  const storageKey = `tago_stylist_chat_v1_${userKey}`;

  // Hide on internal management dashboards and authentication pages
  const isHiddenRoute =
    location.pathname.startsWith('/admin') ||
    location.pathname.startsWith('/provider/dashboard') ||
    location.pathname.startsWith('/auth') ||
    location.pathname === '/login' ||
    location.pathname === '/register';
  const isChatPage = location.pathname === '/dashboard/chat';

  if (isHiddenRoute) {
    return null;
  }

  return (
    <aside
      aria-label="Tư vấn áo dài TàGo"
      style={{
        position: 'fixed',
        bottom: isChatPage ? '96px' : '24px',
        right: '24px',
        zIndex: 99999,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
      }}
    >
      {/* Keep AIChatBot mounted while minimized so draft input, scroll, and in-flight AI replies survive toggling */}
      <div
        className="lume-chat-popup"
        aria-hidden={!isOpen}
        style={{
          width: 'min(385px, calc(100vw - 32px))',
          height: 'min(590px, calc(100vh - 48px))',
          background: 'rgba(255, 255, 255, 0.96)',
          backdropFilter: 'blur(28px)',
          WebkitBackdropFilter: 'blur(28px)',
          borderRadius: '24px',
          boxShadow:
            '0 24px 70px -12px rgba(28, 25, 23, 0.18), 0 10px 30px -4px rgba(0, 0, 0, 0.08), 0 0 0 1px rgba(0, 0, 0, 0.06)',
          overflow: 'hidden',
          display: isOpen ? 'flex' : 'none',
          flexDirection: 'column',
        }}
      >
        <AIChatBot
          key={storageKey}
          storageKey={storageKey}
          isVisible={isOpen}
          onClose={() => setIsOpen(false)}
        />
      </div>

      {!isOpen && (
        /* Concierge Floating Trigger */
        <div
          className="lume-ai-btn-wrapper"
          onMouseEnter={() => setIsHovered(true)}
          onMouseLeave={() => setIsHovered(false)}
        >
          {/* Floating Tooltip Pill */}
          <div
            style={{
              position: 'absolute',
              right: '66px',
              padding: '6px 14px',
              background: 'rgba(255, 255, 255, 0.96)',
              color: '#231F20',
              borderRadius: '999px',
              fontSize: '12px',
              fontWeight: 600,
              whiteSpace: 'nowrap',
              boxShadow: '0 4px 18px rgba(0, 0, 0, 0.08), 0 0 0 1px rgba(0, 0, 0, 0.06)',
              pointerEvents: 'none',
              transition: 'opacity 0.22s ease, transform 0.22s cubic-bezier(0.16, 1, 0.3, 1)',
              opacity: isHovered ? 1 : 0,
              transform: isHovered ? 'translateX(0)' : 'translateX(8px)',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <MessageCircle size={13} style={{ color: '#8E1B2E' }} />
            <span>Tư vấn áo dài TàGo</span>
          </div>

          {/* Trigger Button */}
          <button
            type="button"
            onClick={() => setIsOpen(true)}
            title="Tư vấn chọn áo dài & đặt lịch"
            aria-label="Mở tư vấn áo dài TàGo"
            className="lume-ai-toggle-btn"
            style={{
              width: '50px',
              height: '50px',
              borderRadius: '50%',
              background: '#FFFFFF',
              border: '1.5px solid rgba(142, 27, 46, 0.26)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 8px 24px rgba(35, 31, 32, 0.12), 0 2px 6px rgba(0, 0, 0, 0.05)',
              color: '#8E1B2E',
              position: 'relative',
            }}
          >
            <MessageCircle size={22} style={{ color: '#8E1B2E' }} />
          </button>
        </div>
      )}
    </aside>
  );
};

export default AIFloatingWidget;
