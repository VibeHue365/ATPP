import React, { useState, useEffect } from 'react';
import { Outlet, useLocation, Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { ROUTES } from '../config/routes';

export const AuthLayout: React.FC = () => {
  const location = useLocation();
  const isRegister = location.pathname.includes('/register');
  const isLogin = location.pathname.includes('/login');
  const isAuthTabVisible = isLogin || isRegister;

  const slides = [
    {
      img: '/images/hero-silk-stone-v2.webp',
      title: 'Áo dài di sản Cố đô',
      desc: 'Lụa tơ tằm, cổ phục Huế và lịch chụp ngoại cảnh được sắp xếp minh bạch từ những nhà may địa phương.',
    },
    {
      img: '/images/hero-gam-moi-v2.webp',
      title: 'Gấm dệt tinh xảo, vừa vặn từng số đo',
      desc: 'Chọn kiểu dáng truyền thống hoặc cách tân, giữ lịch và nhận áo ngay tại các tiệm đối tác.',
    },
    {
      img: '/images/hero-hue-heritage-v2.webp',
      title: 'Lưu giữ khoảnh khắc đẹp tại Huế',
      desc: 'Đặt lịch trực tiếp với các studio và nhiếp ảnh gia quen thuộc từng góc phố Đại Nội, sông Hương.',
    },
  ];

  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentSlideIndex((prevIndex) => (prevIndex + 1) % slides.length);
    }, 5500);
    return () => clearInterval(timer);
  }, [slides.length]);

  return (
    <div className="lume-auth-page">
      <div className="lume-auth-container">
        
        {/* Left Side: Editorial Visual Showcase */}
        <div className="lume-auth-visual">
          {/* Background Slide Images */}
          {slides.map((slide, idx) => (
            <div
              key={slide.img}
              className="lume-auth-visual-bg"
              style={{
                backgroundImage: `url('${slide.img}')`,
                opacity: idx === currentSlideIndex ? 1 : 0,
                transform: idx === currentSlideIndex ? 'scale(1.03)' : 'scale(1)',
                transition: 'opacity 1.2s ease-in-out, transform 6s ease-out',
              }}
            />
          ))}

          {/* Dark luxury overlay gradient */}
          <div className="lume-auth-visual-overlay" />

          {/* Top Brand Badge & Slide Dots */}
          <div className="lume-auth-visual-top">
            <Link to={ROUTES.LANDING} className="lume-auth-brand-badge text-decoration-none" style={{ background: '#FFFFFF', padding: '6px 14px', borderRadius: '12px', boxShadow: '0 2px 8px rgba(0,0,0,0.15)' }}>
              <img src="/logo-transparent.png" alt="TàGo" style={{ height: '28px', width: 'auto', objectFit: 'contain' }} />
            </Link>

            <div className="lume-auth-visual-dots">
              {slides.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  aria-label={`Slide ${idx + 1}`}
                  onClick={() => setCurrentSlideIndex(idx)}
                  className={`lume-auth-visual-dot ${idx === currentSlideIndex ? 'active' : ''}`}
                />
              ))}
            </div>
          </div>

          {/* Bottom Editorial Caption */}
          <div className="lume-auth-visual-bottom">
            <div className="lume-auth-visual-card border-none pb-1">
              <h2 className="lume-auth-visual-title">
                {slides[currentSlideIndex].title}
              </h2>
              <p className="lume-auth-visual-desc mb-0">
                {slides[currentSlideIndex].desc}
              </p>
            </div>
          </div>
        </div>

        {/* Right Side: Interactive Auth Form Container */}
        <div className="lume-auth-form-side">
          <div className="lume-auth-form-side-inner">
            
            {/* Top Navigation & Mobile Brand */}
            <div className="lume-auth-top-nav">
              <Link to={ROUTES.LANDING} className="lume-auth-back-btn">
                <ArrowLeft size={14} />
                <span>Quay lại trang chủ</span>
              </Link>

              {/* Mobile Brand Logo */}
              <Link to={ROUTES.LANDING} className="lume-auth-mobile-logo text-decoration-none">
                <img src="/logo-transparent.png" alt="TàGo" style={{ height: '32px', width: 'auto', objectFit: 'contain' }} />
              </Link>
            </div>

            {/* Quick Switch Tab Bar (Shown on Login / Register) */}
            {isAuthTabVisible && (
              <div className="lume-auth-tab-bar">
                <Link
                  to={ROUTES.LOGIN}
                  className={`lume-auth-tab-item ${isLogin ? 'active' : ''}`}
                >
                  Đăng nhập
                </Link>
                <Link
                  to={ROUTES.REGISTER}
                  className={`lume-auth-tab-item ${isRegister ? 'active' : ''}`}
                >
                  Đăng ký
                </Link>
              </div>
            )}

            {/* Form Viewport */}
            <Outlet />

            {/* Bottom Copyright */}
            <div className="mt-6 pt-4 border-t border-[#E8DEDF]/60 text-center text-xs text-[#6B5C60]">
              © {new Date().getFullYear()} TàGo. Bảo mật và bản quyền được đảm bảo.
            </div>

          </div>
        </div>

      </div>
    </div>
  );
};

export default AuthLayout;

