
import {
  CheckCircle
} from 'lucide-react';

export function ProviderFooter() {
  return (
    <footer style={{ borderTop: '1px solid var(--color-light-border)', padding: '16px 32px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--color-text-secondary)', fontWeight: 600 }}>
        <CheckCircle size={14} style={{ color: 'var(--color-primary)' }} />
        <span>Cổng quản lý Đối tác TàGo Huế</span>
      </div>
      <div style={{ color: 'var(--color-text-muted, #665B54)', fontWeight: 500 }}>
        © {new Date().getFullYear()} TàGo Huế
      </div>
    </footer>
  );
}
