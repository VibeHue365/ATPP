import { useEffect, useState } from 'react';
import { Building2, CheckCircle2, Edit3, AlertTriangle, Save, X } from 'lucide-react';
import { payoutsApi } from '../api/providerDashboardApi';
import { useToast } from '../../../components/feedback/Toast';
import type { ProviderPaymentAccount } from './types';

const POPULAR_BANKS = [
  { code: 'VCB', name: 'Vietcombank (Ngân hàng TMCP Ngoại thương Việt Nam)' },
  { code: 'TCB', name: 'Techcombank (Ngân hàng TMCP Kỹ thương Việt Nam)' },
  { code: 'MB', name: 'MB Bank (Ngân hàng TMCP Quân đội)' },
  { code: 'ACB', name: 'ACB (Ngân hàng TMCP Á Châu)' },
  { code: 'BIDV', name: 'BIDV (Ngân hàng TMCP Đầu tư & Phát triển Việt Nam)' },
  { code: 'CTG', name: 'VietinBank (Ngân hàng TMCP Công thương Việt Nam)' },
  { code: 'VPB', name: 'VPBank (Ngân hàng TMCP Việt Nam Thịnh Vượng)' },
  { code: 'TPB', name: 'TPBank (Ngân hàng TMCP Tiên Phong)' },
  { code: 'STB', name: 'Sacombank (Ngân hàng TMCP Sài Gòn Thương Tín)' },
  { code: 'VBA', name: 'Agribank (Ngân hàng NN&PTNT Việt Nam)' },
  { code: 'VIB', name: 'VIB (Ngân hàng TMCP Quốc tế Việt Nam)' },
  { code: 'HDB', name: 'HDBank (Ngân hàng TMCP Phát triển TP.HCM)' },
  { code: 'OCB', name: 'OCB (Ngân hàng TMCP Phương Đông)' },
  { code: 'MSB', name: 'MSB (Ngân hàng TMCP Hàng Hải Việt Nam)' },
];

export function ProviderBankAccountCard() {
  const toast = useToast();
  const [account, setAccount] = useState<ProviderPaymentAccount | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [selectedBankCode, setSelectedBankCode] = useState('VCB');
  const [customBankName, setCustomBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountHolder, setAccountHolder] = useState('');

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await payoutsApi.getBankAccounts<{
          paymentAccounts?: ProviderPaymentAccount[];
        }>();
        if (!mounted) return;
        const list = res?.paymentAccounts || [];
        const def = list.find((a) => a.isDefault) || list[0] || null;
        setAccount(def);
        if (def) {
          const matched = POPULAR_BANKS.find(
            (b) => b.code === def.bankCode || b.name === def.bankName,
          );
          if (matched) {
            setSelectedBankCode(matched.code);
            setCustomBankName('');
          } else {
            setSelectedBankCode('OTHER');
            setCustomBankName(def.bankName || '');
          }
          setAccountNumber(def.accountNumber || '');
          setAccountHolder(def.accountHolder || '');
        }
      } catch {
        // Silent initial load failure; user can still edit
      } finally {
        if (mounted) setIsLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const matchedBank = POPULAR_BANKS.find((b) => b.code === selectedBankCode);
    const bankName =
      selectedBankCode === 'OTHER'
        ? customBankName.trim()
        : matchedBank?.name || selectedBankCode;
    const bankCode =
      selectedBankCode === 'OTHER' ? undefined : selectedBankCode;

    if (!bankName) {
      toast.error('Vui lòng chọn hoặc nhập tên ngân hàng.');
      return;
    }
    const cleanStk = accountNumber.trim();
    if (!/^[0-9]{6,20}$/.test(cleanStk)) {
      toast.error('Số tài khoản phải gồm 6 đến 20 chữ số.');
      return;
    }
    if (!accountHolder.trim()) {
      toast.error('Vui lòng nhập tên chủ tài khoản.');
      return;
    }

    setIsSaving(true);
    try {
      const res = await payoutsApi.upsertBankAccount<{
        paymentAccounts?: ProviderPaymentAccount[];
      }>({
        bankName,
        bankCode,
        accountNumber: cleanStk,
        accountHolder: accountHolder.trim().toUpperCase(),
      });
      const list = res?.paymentAccounts || [];
      const def = list.find((a) => a.isDefault) || list[0] || null;
      setAccount(def);
      setIsEditing(false);
      toast.success('Đã lưu tài khoản ngân hàng nhận giải ngân!');
    } catch (err: unknown) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Không thể cập nhật tài khoản ngân hàng.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section className="pp-bank-card" aria-label="Tài khoản ngân hàng nhận giải ngân">
      <div className="pp-bank-header">
        <div className="pp-bank-title-wrap">
          <div className="pp-bank-icon">
            <Building2 size={18} />
          </div>
          <div>
            <div className="pp-bank-title-row">
              <h3 className="pp-bank-title">Tài khoản ngân hàng nhận giải ngân</h3>
              {account ? (
                <span className="pp-bank-badge pp-bank-badge--ok">
                  <CheckCircle2 size={12} />
                  <span>Đã liên kết</span>
                </span>
              ) : (
                !isLoading && (
                  <span className="pp-bank-badge pp-bank-badge--warn">
                    <AlertTriangle size={12} />
                    <span>Chưa cập nhật</span>
                  </span>
                )
              )}
            </div>
            <p className="pp-bank-sub">
              Admin sẽ đối soát và tự động giải ngân doanh thu vào tài khoản ngân hàng này.
            </p>
          </div>
        </div>

        {!isEditing && (
          <button
            type="button"
            className="pp-bank-edit-btn"
            onClick={() => setIsEditing(true)}
            disabled={isLoading}
          >
            <Edit3 size={14} />
            <span>{account ? 'Thay đổi STK' : 'Thêm tài khoản ngân hàng'}</span>
          </button>
        )}
      </div>

      {!isEditing ? (
        account ? (
          <div className="pp-bank-summary">
            <div className="pp-bank-field">
              <span className="pp-bank-field-label">Ngân hàng</span>
              <span className="pp-bank-field-val">
                {account.bankCode ? `[${account.bankCode}] ` : ''}
                {account.bankName}
              </span>
            </div>
            <div className="pp-bank-field">
              <span className="pp-bank-field-label">Số tài khoản</span>
              <span className="pp-bank-field-val pp-bank-stk">
                {account.accountNumber || account.accountNumberMasked}
              </span>
            </div>
            <div className="pp-bank-field">
              <span className="pp-bank-field-label">Chủ tài khoản</span>
              <span className="pp-bank-field-val">{account.accountHolder}</span>
            </div>
          </div>
        ) : !isLoading ? (
          <div className="pp-bank-empty">
            Bạn chưa khai báo tài khoản ngân hàng. Vui lòng thêm STK để hệ thống có thể tự động giải ngân (Auto-Payout).
          </div>
        ) : null
      ) : (
        <form className="pp-bank-form" onSubmit={handleSave}>
          <div className="pp-bank-form-grid">
            <label className="pp-bank-input-group">
              <span>Ngân hàng / Mã ngân hàng *</span>
              <select
                value={selectedBankCode}
                onChange={(e) => setSelectedBankCode(e.target.value)}
                required
              >
                {POPULAR_BANKS.map((b) => (
                  <option key={b.code} value={b.code}>
                    {b.code} — {b.name}
                  </option>
                ))}
                <option value="OTHER">Ngân hàng khác (nhập tay)...</option>
              </select>
            </label>

            {selectedBankCode === 'OTHER' && (
              <label className="pp-bank-input-group">
                <span>Tên ngân hàng *</span>
                <input
                  type="text"
                  value={customBankName}
                  onChange={(e) => setCustomBankName(e.target.value)}
                  placeholder="Ví dụ: Ngân hàng Bản Việt (BVBank)"
                  required
                />
              </label>
            )}

            <label className="pp-bank-input-group">
              <span>Số tài khoản *</span>
              <input
                type="text"
                inputMode="numeric"
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, ''))}
                placeholder="Nhập số tài khoản (6-20 chữ số)"
                required
              />
            </label>

            <label className="pp-bank-input-group">
              <span>Tên chủ tài khoản *</span>
              <input
                type="text"
                value={accountHolder}
                onChange={(e) => setAccountHolder(e.target.value.toUpperCase())}
                placeholder="VD: NGUYEN VAN A"
                required
              />
            </label>
          </div>

          <div className="pp-bank-form-actions">
            <button
              type="button"
              className="pp-bank-cancel-btn"
              onClick={() => setIsEditing(false)}
              disabled={isSaving}
            >
              <X size={14} />
              <span>Hủy</span>
            </button>
            <button
              type="submit"
              className="pp-bank-save-btn"
              disabled={isSaving}
            >
              <Save size={14} />
              <span>{isSaving ? 'Đang lưu...' : 'Lưu tài khoản ngân hàng'}</span>
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
