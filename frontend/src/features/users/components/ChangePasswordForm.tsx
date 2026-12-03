import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { authService } from '../../auth/services/authService';
import { useToast } from '../../../components/feedback/Toast';
import { Input } from '../../../components/common/Input';
import { Button } from '../../../components/common/Button';
import { ROUTES } from '../../../config/routes';
import { Check, Circle, Eye, EyeOff, Info, KeyRound, Lock } from 'lucide-react';

interface ChangePasswordFormProps {
  onSuccess?: () => void;
  hasLocalPassword?: boolean;
  onPasswordSet?: () => void;
  redirectOnChange?: boolean;
}

const WEAK_PASSWORDS = new Set([
  '12345678',
  'password',
  'password123',
  'qwerty123',
  'admin1234',
  'letmein123',
]);

function translatePasswordError(rawMessage?: string): string {
  const msg = (rawMessage || '').trim();
  const lower = msg.toLowerCase();
  if (lower.includes('current password is incorrect')) {
    return 'Mật khẩu hiện tại không chính xác. Vui lòng kiểm tra lại.';
  }
  if (lower.includes('different from current password')) {
    return 'Mật khẩu mới phải khác mật khẩu hiện tại.';
  }
  if (lower.includes('too weak')) {
    return 'Mật khẩu quá phổ biến và dễ đoán. Vui lòng chọn mật khẩu mạnh hơn.';
  }
  if (lower.includes('at least one letter and one number')) {
    return 'Mật khẩu mới bắt buộc có ít nhất 1 chữ cái và 1 chữ số.';
  }
  if (lower.includes('at least 8 characters')) {
    return 'Mật khẩu mới phải có tối thiểu 8 ký tự.';
  }
  if (lower.includes('does not have a local password')) {
    return 'Tài khoản này đang đăng nhập qua Google và chưa có mật khẩu riêng.';
  }
  return msg || 'Không thể cập nhật mật khẩu. Vui lòng thử lại.';
}

export const ChangePasswordForm: React.FC<ChangePasswordFormProps> = ({
  onSuccess,
  hasLocalPassword = true,
  onPasswordSet,
  redirectOnChange = true,
}) => {
  const toast = useToast();
  const navigate = useNavigate();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{
    current?: string;
    next?: string;
    confirm?: string;
  }>({});

  const passwordChecks = useMemo(() => {
    const hasMinLength = newPassword.length >= 8;
    const hasLetter = /[a-zA-Z]/.test(newPassword);
    const hasNumber = /[0-9]/.test(newPassword);
    const hasUpperOrSpecial =
      /[A-Z]/.test(newPassword) || /[^a-zA-Z0-9]/.test(newPassword);
    const isNotWeak =
      newPassword.length > 0 &&
      !WEAK_PASSWORDS.has(newPassword.trim().toLowerCase());

    let score = 0;
    if (hasMinLength) score += 1;
    if (hasLetter && hasNumber) score += 1;
    if (hasUpperOrSpecial) score += 1;
    if (newPassword.length >= 12 && /[A-Z]/.test(newPassword) && /[^a-zA-Z0-9]/.test(newPassword)) {
      score += 1;
    }
    if (!isNotWeak && newPassword.length > 0) {
      score = Math.min(score, 1);
    }

    const strengthMeta =
      newPassword.length === 0
        ? { label: '', tone: 'empty' as const }
        : score <= 1
          ? { label: 'Yếu', tone: 'weak' as const }
          : score === 2
            ? { label: 'Trung bình', tone: 'medium' as const }
            : score === 3
              ? { label: 'Mạnh', tone: 'strong' as const }
              : { label: 'Rất mạnh', tone: 'very-strong' as const };

    return {
      hasMinLength,
      hasLetter,
      hasNumber,
      hasUpperOrSpecial,
      isNotWeak,
      score,
      strengthMeta,
    };
  }, [newPassword]);

  const clearFieldError = (field: 'current' | 'next' | 'confirm') => {
    setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: { current?: string; next?: string; confirm?: string } = {};

    if (hasLocalPassword && !currentPassword) {
      nextErrors.current = 'Vui lòng nhập mật khẩu hiện tại.';
    }
    if (!newPassword) {
      nextErrors.next = 'Vui lòng nhập mật khẩu mới.';
    } else if (!passwordChecks.hasMinLength) {
      nextErrors.next = 'Mật khẩu mới phải có tối thiểu 8 ký tự.';
    } else if (!passwordChecks.hasLetter || !passwordChecks.hasNumber) {
      nextErrors.next = 'Mật khẩu mới cần có ít nhất 1 chữ cái và 1 chữ số.';
    } else if (!passwordChecks.isNotWeak) {
      nextErrors.next = 'Mật khẩu này quá phổ biến, vui lòng chọn mật khẩu mạnh hơn.';
    } else if (hasLocalPassword && currentPassword && newPassword === currentPassword) {
      nextErrors.next = 'Mật khẩu mới phải khác mật khẩu hiện tại.';
    }

    if (!confirmPassword) {
      nextErrors.confirm = 'Vui lòng nhập lại mật khẩu mới.';
    } else if (newPassword !== confirmPassword) {
      nextErrors.confirm = 'Mật khẩu xác nhận không trùng khớp.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);

    try {
      if (!hasLocalPassword) {
        await authService.setPassword({ newPassword });
        toast.success('Thiết lập mật khẩu đăng nhập thành công!');
        setNewPassword('');
        setConfirmPassword('');
        onPasswordSet?.();
        onSuccess?.();
        return;
      }

      await authService.changePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');

      if (redirectOnChange) {
        toast.success('Đổi mật khẩu thành công! Vui lòng đăng nhập lại bằng mật khẩu mới.');
        window.dispatchEvent(new Event('auth-logout'));
        navigate(ROUTES.LOGIN, { replace: true });
      } else {
        toast.success('Thay đổi mật khẩu thành công!');
        onSuccess?.();
      }
    } catch (err: unknown) {
      const rawMessage = err instanceof Error ? err.message : '';
      const friendly = translatePasswordError(rawMessage);
      if (rawMessage.toLowerCase().includes('current password is incorrect')) {
        setFieldErrors({ current: friendly });
      } else {
        setFieldErrors({ next: friendly });
      }
      toast.error(friendly);
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderToggleBtn = (shown: boolean, toggle: () => void, label: string) => (
    <button
      type="button"
      className="lume-pw-eye-btn"
      onClick={toggle}
      aria-label={shown ? `Ẩn ${label}` : `Hiện ${label}`}
      title={shown ? `Ẩn ${label}` : `Hiện ${label}`}
    >
      {shown ? <EyeOff size={16} /> : <Eye size={16} />}
    </button>
  );

  return (
    <form onSubmit={handleSubmit} className="vh-panel-fade lume-sec-pw-form" noValidate>
      <div className="lume-sec-pw-header">
        <div className="lume-sec-pw-title-row">
          <div className="lume-sec-pw-icon">
            <KeyRound size={17} />
          </div>
          <div>
            <h3 className="lume-sec-card-heading">
              {hasLocalPassword ? 'Thay đổi mật khẩu tài khoản' : 'Thiết lập mật khẩu đăng nhập'}
            </h3>
            <p className="lume-sec-card-sub">
              {hasLocalPassword
                ? 'Đổi mật khẩu định kỳ giúp bảo vệ tài khoản và lịch đặt của bạn an toàn hơn.'
                : 'Tài khoản của bạn hiện đăng nhập bằng Google. Tạo mật khẩu riêng để có thể đăng nhập bằng Email bất cứ lúc nào.'}
            </p>
          </div>
        </div>
      </div>

      <div className="lume-sec-pw-fields">
        {hasLocalPassword && (
          <div className="lume-sec-pw-field-wrap">
            <div className="lume-sec-pw-label-row">
              <span className="lume-sec-pw-label-text">Mật khẩu hiện tại</span>
              <Link to={ROUTES.FORGOT_PASSWORD} className="lume-sec-forgot-link">
                Quên mật khẩu hiện tại?
              </Link>
            </div>
            <Input
              type={showCurrent ? 'text' : 'password'}
              placeholder="Nhập mật khẩu hiện tại"
              value={currentPassword}
              onChange={(e) => {
                setCurrentPassword(e.target.value);
                clearFieldError('current');
              }}
              leftIcon={<Lock size={17} />}
              rightIcon={renderToggleBtn(showCurrent, () => setShowCurrent((v) => !v), 'mật khẩu hiện tại')}
              error={fieldErrors.current}
              autoComplete="current-password"
              aria-label="Mật khẩu hiện tại"
            />
          </div>
        )}

        <div className="lume-sec-pw-field-wrap">
          <Input
            label="Mật khẩu mới"
            type={showNew ? 'text' : 'password'}
            placeholder="Tối thiểu 8 ký tự, gồm chữ và số"
            value={newPassword}
            onChange={(e) => {
              setNewPassword(e.target.value);
              clearFieldError('next');
            }}
            leftIcon={<Lock size={17} />}
            rightIcon={renderToggleBtn(showNew, () => setShowNew((v) => !v), 'mật khẩu mới')}
            error={fieldErrors.next}
            autoComplete="new-password"
          />

          {/* Live strength meter */}
          {newPassword.length > 0 && (
            <div className="lume-pw-strength" aria-live="polite">
              <div className="lume-pw-strength-bars">
                {[1, 2, 3, 4].map((idx) => (
                  <span
                    key={idx}
                    className={`lume-pw-strength-bar ${
                      passwordChecks.score >= idx ? `is-${passwordChecks.strengthMeta.tone}` : ''
                    }`}
                  />
                ))}
              </div>
              <span className={`lume-pw-strength-label is-${passwordChecks.strengthMeta.tone}`}>
                Độ mạnh: {passwordChecks.strengthMeta.label}
              </span>
            </div>
          )}

          {/* Checklist */}
          <ul className="lume-pw-rules" aria-label="Tiêu chí mật khẩu">
            <li className={passwordChecks.hasMinLength ? 'is-met' : ''}>
              {passwordChecks.hasMinLength ? <Check size={13} /> : <Circle size={12} />}
              <span>Tối thiểu 8 ký tự</span>
            </li>
            <li className={passwordChecks.hasLetter ? 'is-met' : ''}>
              {passwordChecks.hasLetter ? <Check size={13} /> : <Circle size={12} />}
              <span>Có ít nhất 1 chữ cái (a-z, A-Z)</span>
            </li>
            <li className={passwordChecks.hasNumber ? 'is-met' : ''}>
              {passwordChecks.hasNumber ? <Check size={13} /> : <Circle size={12} />}
              <span>Có ít nhất 1 chữ số (0-9)</span>
            </li>
            <li className={passwordChecks.hasUpperOrSpecial ? 'is-met' : ''}>
              {passwordChecks.hasUpperOrSpecial ? <Check size={13} /> : <Circle size={12} />}
              <span>Khuyến nghị có chữ in hoa hoặc ký tự đặc biệt</span>
            </li>
          </ul>
        </div>

        <div className="lume-sec-pw-field-wrap">
          <Input
            label="Xác nhận mật khẩu mới"
            type={showConfirm ? 'text' : 'password'}
            placeholder="Nhập lại mật khẩu mới"
            value={confirmPassword}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              clearFieldError('confirm');
            }}
            leftIcon={<Lock size={17} />}
            rightIcon={renderToggleBtn(showConfirm, () => setShowConfirm((v) => !v), 'xác nhận mật khẩu')}
            error={
              fieldErrors.confirm ||
              (confirmPassword.length > 0 && confirmPassword !== newPassword
                ? 'Mật khẩu xác nhận chưa trùng khớp.'
                : undefined)
            }
            autoComplete="new-password"
          />
        </div>
      </div>

      {hasLocalPassword && (
        <div className="lume-sec-pw-notice">
          <Info size={14} />
          <span>
            Để bảo vệ tài khoản, sau khi cập nhật mật khẩu bạn sẽ được đăng xuất khỏi toàn bộ thiết bị và đăng nhập lại bằng mật khẩu mới.
          </span>
        </div>
      )}

      <div className="lume-sec-pw-actions">
        <Button
          type="submit"
          variant="primary"
          isLoading={isSubmitting}
          leftIcon={<Check size={17} />}
        >
          {hasLocalPassword ? 'Cập nhật mật khẩu' : 'Thiết lập mật khẩu'}
        </Button>
      </div>
    </form>
  );
};
