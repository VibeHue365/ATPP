import React, { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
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

  // Hide on internal management dashboards
  const isDashboard =
    location.pathname.startsWith('/admin') ||
    location.pathname.startsWith('/provider/dashboard');
  const isChatPage = location.pathname === '/dashboard/chat';

  if (isDashboard) {
    return null;
  }

  return (
    <aside
      aria-label="TàGo Stylist AI"
      style={{
        position: 'fixed',
        bottom: isChatPage ? '80px' : '24px',
        right: isChatPage ? '20px' : '24px',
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
        /* Luxury Concierge Floating Pill / Orb */
        <div
          className="lume-ai-btn-wrapper"
          onMouseEnter={() => setIsHovered(true)}
          onMouseLeave={() => setIsHovered(false)}
        >
          {/* Subtle Ambient Breathing Halo */}
          <div className="lume-ai-pulse-ring" />

          {/* Minimalist Floating Tooltip Pill */}
          <div
            style={{
              position: 'absolute',
              right: '66px',
              padding: '6px 14px',
              background: 'rgba(255, 255, 255, 0.92)',
              backdropFilter: 'blur(16px)',
              WebkitBackdropFilter: 'blur(16px)',
              color: '#1C1917',
              borderRadius: '999px',
              fontSize: '12px',
              fontWeight: 600,
              whiteSpace: 'nowrap',
              boxShadow: '0 4px 18px rgba(0, 0, 0, 0.08), 0 0 0 1px rgba(0, 0, 0, 0.05)',
              pointerEvents: 'none',
              transition: 'opacity 0.22s ease, transform 0.22s cubic-bezier(0.16, 1, 0.3, 1)',
              opacity: isHovered ? 1 : 0,
              transform: isHovered ? 'translateX(0)' : 'translateX(8px)',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <Sparkles size={13} style={{ color: '#8E1B2E' }} />
            <span>TàGo Stylist AI</span>
          </div>

          {/* Trigger Button - Pearl Glass & Imperial Wine Red Sparkle */}
          <button
            type="button"
            onClick={() => setIsOpen(true)}
            title="TàGo Stylist AI - Tư vấn phong cách Áo Dài"
            aria-label="Mở TàGo Stylist AI"
            className="lume-ai-toggle-btn"
            style={{
              width: '54px',
              height: '54px',
              borderRadius: '50%',
              background: 'linear-gradient(135deg, #FFFFFF 0%, #FCFAF7 60%, #F5EFEB 100%)',
              border: '1.5px solid rgba(142, 27, 46, 0.28)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow:
                '0 10px 28px rgba(142, 27, 46, 0.16), 0 3px 10px rgba(0, 0, 0, 0.06), inset 0 1px 2px #FFFFFF',
              color: '#8E1B2E',
              position: 'relative',
            }}
          >
            <Sparkles size={23} className="lume-ai-sparkle-icon" style={{ color: '#8E1B2E' }} />
          </button>
        </div>
      )}
    </aside>
  );
};

export default AIFloatingWidget;
