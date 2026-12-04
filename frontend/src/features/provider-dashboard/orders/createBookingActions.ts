import Swal from 'sweetalert2';
import type { useToast } from '../../../components/feedback/Toast';
import { API_BASE_URL } from '../../../config/env';
import { bookingsApi } from '../api/providerDashboardApi';
import { statusDisplayMap } from '../constants';
import type { Order } from '../types';
import type { useProviderOrderState } from './useProviderOrderState';
import { httpClient } from '../../../services/httpClient';
import { staffApi } from '../staff/staffApi';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateKeyVn(dateKey?: string | null): string {
  if (!dateKey) return '';
  const parts = String(dateKey).slice(0, 10).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : dateKey;
}

type Dependencies = Pick<ReturnType<typeof useProviderOrderState>,
  'orders' | 'setActionMenuId' | 'setOrders'
> &
{
  toast: ReturnType<typeof useToast>;
  fetchOrders: (silent?: boolean, force?: boolean) => Promise<void>;
};

/** Recreated each render so handlers retain the dashboard's existing closure semantics. */
export function createBookingActions({ orders, setActionMenuId, setOrders, toast, fetchOrders }: Dependencies) {
  const changeOrderStatus = async (_id: string, apiStatus: string): Promise<boolean | void> => {
    const order = orders.find(o => o._id === _id || o.id === _id);

    // ===== OPTION 1A: Chấp nhận lịch chụp → Bắt buộc chọn thợ chụp rảnh nếu chưa phân công =====
    const isPhotographyOrder = order?.bookingType === 'PHOTOGRAPHY' || order?.bookingType === 'COMBO' || order?.items?.some((i: any) => i.itemType === 'PHOTOGRAPHY_PACKAGE');
    if (apiStatus === 'CONFIRMED' && isPhotographyOrder) {
      try {
        const avail = await staffApi.getAvailableStaffForBooking(_id);
        const staffList = Array.isArray(avail?.staff) ? avail.staff : [];
        const hasTeam = (avail?.activeStaffCount ?? staffList.length) > 0;

        if (avail?.scheduleId && hasTeam && !avail.currentAssignedStaffId) {
          const freeStaff = staffList.filter((st) => st.available);
          const firstFreeId = freeStaff[0]?.staffId ?? '';
          const scheduleMeta = [
            avail.dateKey ? `Ngày ${formatDateKeyVn(avail.dateKey)}` : '',
            avail.timeSlot ? `Khung giờ ${avail.timeSlot}` : '',
          ]
            .filter(Boolean)
            .join(' · ');

          const staffCardsHtml = staffList
            .map((st) => {
              const isAvail = Boolean(st.available);
              const isChecked = isAvail && st.staffId === firstFreeId;
              const initial = escapeHtml((st.name || 'T').charAt(0).toUpperCase());
              const safeName = escapeHtml(st.name);
              const safeSpecialty = st.specialty ? ` · ${escapeHtml(st.specialty)}` : '';
              const safePhone = escapeHtml(st.phone || '');
              const badgeHtml = isAvail
                ? `<span style="font-size:11px;font-weight:700;color:#047857;background:#ECFDF5;border:1px solid #A7F3D0;padding:3px 9px;border-radius:999px;white-space:nowrap;">Đang rảnh</span>`
                : `<span style="font-size:11px;font-weight:700;color:#B91C1C;background:#FEF2F2;border:1px solid #FECACA;padding:3px 9px;border-radius:999px;white-space:nowrap;">${escapeHtml(st.conflictReason || 'Đang bận')}</span>`;

              return `
                <label
                  class="tago-approve-staff-card"
                  style="
                    display:flex;align-items:center;justify-content:space-between;gap:10px;
                    padding:11px 13px;border-radius:11px;
                    border:1.5px solid ${isChecked ? '#8E1B2E' : '#E7DAC9'};
                    background:${isAvail ? (isChecked ? '#FFF8F9' : '#FFFFFF') : '#F8FAFC'};
                    opacity:${isAvail ? '1' : '0.62'};
                    cursor:${isAvail ? 'pointer' : 'not-allowed'};
                    transition:border-color 0.15s ease, background 0.15s ease;
                  "
                >
                  <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                    <input
                      type="radio"
                      name="approve-staff-pick"
                      value="${escapeHtml(st.staffId)}"
                      data-staff-name="${safeName}"
                      ${isChecked ? 'checked' : ''}
                      ${isAvail ? '' : 'disabled'}
                      style="accent-color:#8E1B2E;width:16px;height:16px;flex-shrink:0;"
                    />
                    <div style="width:34px;height:34px;border-radius:999px;background:#F5E6E8;color:#8E1B2E;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px;flex-shrink:0;">
                      ${initial}
                    </div>
                    <div style="min-width:0;text-align:left;">
                      <div style="font-size:13.5px;font-weight:750;color:#231F20;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                        ${safeName}<span style="font-weight:500;color:#6B5E54;">${safeSpecialty}</span>
                      </div>
                      <div style="font-size:12px;color:#6B5E54;">SĐT: ${safePhone || 'Chưa cập nhật'}</div>
                    </div>
                  </div>
                  ${badgeHtml}
                </label>
              `;
            })
            .join('');

          const emptyAvailWarning =
            freeStaff.length === 0
              ? `<div style="background:#FEF2F2;border:1px solid #FECACA;color:#991B1B;border-radius:10px;padding:10px 12px;font-size:12.5px;line-height:1.45;">
                   Hiện không có thợ chụp nào rảnh trong khung giờ này. Vui lòng kiểm tra lịch nghỉ hoặc điều phối lại các đơn trùng giờ trước khi duyệt.
                 </div>`
              : '';

          const pickResult = await Swal.fire({
            title: 'Chấp nhận lịch & Phân công thợ chụp',
            html: `
              <div style="display:flex;flex-direction:column;gap:12px;text-align:left;padding:4px 0;">
                ${
                  scheduleMeta
                    ? `<div style="display:inline-flex;align-items:center;gap:6px;background:#FCF9F2;border:1px solid #E7DAC9;color:#8E1B2E;padding:7px 11px;border-radius:9px;font-size:12.5px;font-weight:700;">
                         📅 ${escapeHtml(scheduleMeta)}
                       </div>`
                    : ''
                }
                <p style="margin:0;font-size:12.5px;color:#57534E;line-height:1.5;">
                  Chọn <strong>1 thợ chụp đang rảnh</strong> để phụ trách ca này. Sau khi xác nhận, khách hàng sẽ thấy thông tin liên hệ thợ và ca chụp sẽ hiển thị ngay trên Cổng Thợ chụp.
                </p>
                ${emptyAvailWarning}
                <div id="tago-approve-staff-list" style="display:flex;flex-direction:column;gap:8px;max-height:260px;overflow-y:auto;padding-right:2px;">
                  ${staffCardsHtml}
                </div>
              </div>
            `,
            showCancelButton: true,
            showConfirmButton: freeStaff.length > 0,
            confirmButtonText: 'Xác nhận & Phân công thợ',
            cancelButtonText: 'Hủy',
            confirmButtonColor: '#8E1B2E',
            cancelButtonColor: '#9CA3AF',
            width: 520,
            didOpen: () => {
              const container = document.getElementById('tago-approve-staff-list');
              if (!container) return;
              container.addEventListener('change', () => {
                const labels = container.querySelectorAll('.tago-approve-staff-card');
                labels.forEach((lbl) => {
                  const input = lbl.querySelector('input[type="radio"]') as HTMLInputElement | null;
                  if (!input || input.disabled) return;
                  (lbl as HTMLElement).style.borderColor = input.checked ? '#8E1B2E' : '#E7DAC9';
                  (lbl as HTMLElement).style.background = input.checked ? '#FFF8F9' : '#FFFFFF';
                });
              });
            },
            preConfirm: () => {
              const checked = document.querySelector(
                'input[name="approve-staff-pick"]:checked',
              ) as HTMLInputElement | null;
              if (!checked?.value) {
                Swal.showValidationMessage('Vui lòng chọn một thợ chụp đang rảnh.');
                return false;
              }
              return {
                staffId: checked.value,
                staffName: checked.dataset.staffName || 'Thợ chụp đã chọn',
              };
            },
          });

          if (!pickResult.isConfirmed || !pickResult.value?.staffId) {
            setActionMenuId(null);
            return false;
          }

          await bookingsApi.updateStatus(_id, {
            status: 'CONFIRMED',
            assignedStaffId: pickResult.value.staffId,
          });
          const displayStatus = statusDisplayMap.CONFIRMED || 'CONFIRMED';
          setOrders((prev) =>
            prev.map((o) =>
              o._id === _id || o.id === _id
                ? { ...o, status: displayStatus, rawStatus: 'CONFIRMED' }
                : o,
            ),
          );
          if (fetchOrders) {
            await fetchOrders(true, true);
          }
          toast.success(
            `Đã chấp nhận lịch chụp và phân công thợ ${pickResult.value.staffName}!`,
          );
          setActionMenuId(null);
          return true;
        }
      } catch (err: any) {
        toast.error(err?.message || 'Không thể tải danh sách thợ chụp rảnh để duyệt đơn.');
        setActionMenuId(null);
        throw err;
      }
    }

    // ===== PHOTOGRAPHY / COMBO: Bàn giao sản phẩm buổi chụp → AWAITING_REVIEW =====
    if (apiStatus === 'AWAITING_REVIEW' && isPhotographyOrder) {
      const result = await Swal.fire({
        title: 'Bàn giao sản phẩm buổi chụp',
        html: `
          <div style="display: flex; flex-direction: column; gap: 14px; text-align: left; padding: 6px 0;">
            <p style="font-size: 13px; color: #4B5563; margin: 0; line-height: 1.5;">
              Nhập <strong>Link Kho Ảnh Gốc (Google Drive / Cloud)</strong> và/hoặc <strong>Tải lên ảnh xem trước</strong> để gửi cho khách hàng xem & xác nhận.
            </p>

            <div style="display: flex; flex-direction: column; gap: 6px;">
              <label for="delivery-drive-url-input" style="font-size: 12.5px; font-weight: 700; color: #1E293B; display: flex; align-items: center; gap: 6px;">
                🔗 Link Kho Ảnh Gốc (Google Drive / Cloud)
              </label>
              <input
                type="url"
                id="delivery-drive-url-input"
                placeholder="https://drive.google.com/drive/folders/..."
                style="
                  width: 100%;
                  padding: 10px 12px;
                  border: 1.5px solid #CBD5E1;
                  border-radius: 8px;
                  font-size: 13px;
                  box-sizing: border-box;
                  outline: none;
                "
                value="${(order as any)?.deliveryDriveUrl || ''}"
              />
              <small style="font-size: 11px; color: #64748B;">Lưu ý: Bật quyền "Người có liên kết có thể xem" cho thư mục Drive.</small>
            </div>

            <div style="border-top: 1px dashed #E2E8F0; margin: 2px 0;"></div>

            <div style="display: flex; flex-direction: column; gap: 6px; align-items: center;">
              <label style="font-size: 12.5px; font-weight: 700; color: #1E293B; width: 100%; text-align: left;">
                📸 Ảnh kết quả xem trước
              </label>
              <label for="delivered-photo-input" style="
                width: 100%;
                height: 100px;
                border: 2px dashed #BFDBFE;
                border-radius: 12px;
                background-color: #EFF6FF;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                transition: all 0.2s ease-in-out;
                gap: 4px;
                padding: 12px;
                box-sizing: border-box;
              "
              onmouseover="this.style.borderColor='#1D4ED8'; this.style.backgroundColor='#DBEAFE';"
              onmouseout="this.style.borderColor='#BFDBFE'; this.style.backgroundColor='#EFF6FF';"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#1D4ED8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                <span style="font-size: 12px; font-weight: 700; color: #1D4ED8;">Tải lên ảnh kết quả</span>
                <span style="font-size: 11px; color: #6B7280;">Hỗ trợ nhiều hình ảnh JPG, PNG, WEBP</span>
                <input type="file" id="delivered-photo-input" multiple accept="image/*" style="display: none;" />
              </label>
              <div id="delivered-photo-preview" style="
                display: flex;
                gap: 8px;
                flex-wrap: wrap;
                justify-content: center;
                margin-top: 10px;
                width: 100%;
              "></div>
            </div>
          </div>
        `,
        showCancelButton: true,
        confirmButtonColor: '#1D4ED8',
        cancelButtonColor: '#9CA3AF',
        confirmButtonText: '📸 Bàn giao ảnh cho khách hàng',
        cancelButtonText: 'Hủy',
        background: 'white',
        didOpen: () => {
          const fileInput = document.getElementById('delivered-photo-input') as HTMLInputElement;
          const previewContainer = document.getElementById('delivered-photo-preview') as HTMLDivElement;
          if (fileInput && previewContainer) {
            fileInput.addEventListener('change', async (e: any) => {
              const files = e.target.files;
              if (!files || files.length === 0) return;
              previewContainer.innerHTML = '<span style="font-size: 12px; color: #1D4ED8; font-weight: 600;">⏳ Đang tải ảnh...</span>';
              const uploadedUrls: string[] = [];
              try {
                for (let i = 0; i < files.length; i++) {
                  const formData = new FormData();
                  formData.append('file', files[i]);
                  const res: any = await bookingsApi.uploadReference(formData);
                  if (res.url) uploadedUrls.push(res.url);
                }
                previewContainer.innerHTML = '';
                uploadedUrls.forEach(url => {
                  const wrapper = document.createElement('div');
                  wrapper.style.cssText = 'position:relative;width:64px;height:64px;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.06);border:2px solid #BFDBFE;';
                  const img = document.createElement('img');
                  img.src = url.startsWith('http') ? url : `${API_BASE_URL}${url}`;
                  img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
                  img.className = 'delivered-uploaded-img';
                  img.dataset.url = url;
                  wrapper.appendChild(img);
                  previewContainer.appendChild(wrapper);
                });
              } catch (_err) {
                previewContainer.innerHTML = '<span style="font-size: 12px; color: #C0392B; font-weight: 600;">❌ Tải ảnh thất bại!</span>';
              }
            });
          }
        },
        preConfirm: () => {
          const driveInput = document.getElementById('delivery-drive-url-input') as HTMLInputElement;
          const driveUrl = driveInput?.value?.trim() || '';

          const imgs = document.querySelectorAll('.delivered-uploaded-img');
          const deliveredPhotos: string[] = [];
          imgs.forEach((img: any) => {
            if (img.dataset.url) deliveredPhotos.push(img.dataset.url);
          });

          if (!driveUrl && deliveredPhotos.length === 0) {
            Swal.showValidationMessage('Vui lòng nhập Link Drive kho ảnh hoặc tải lên ít nhất 1 ảnh kết quả!');
            return false;
          }

          if (driveUrl && !/^https?:\/\//i.test(driveUrl)) {
            Swal.showValidationMessage('Đường dẫn Drive không hợp lệ! Vui lòng nhập URL hợp lệ (bắt đầu bằng http:// hoặc https://)');
            return false;
          }

          return { deliveredPhotos, deliveryDriveUrl: driveUrl };
        }
      });

      if (!result.isConfirmed || !result.value) {
        setActionMenuId(null);
        return;
      }

      const { deliveredPhotos, deliveryDriveUrl } = result.value;
      try {
        await bookingsApi.updateStatus(_id, {
          status: apiStatus,
          deliveredPhotos: deliveredPhotos.length > 0 ? deliveredPhotos : undefined,
          deliveryDriveUrl: deliveryDriveUrl || undefined,
        });
        const displayStatus = statusDisplayMap[apiStatus] || apiStatus;
        setOrders(prev => prev.map(o => (o._id === _id || o.id === _id) ? { ...o, status: displayStatus, rawStatus: apiStatus, deliveredPhotos, deliveryDriveUrl } : o));
        toast.success('Đã bàn giao sản phẩm ảnh cho khách hàng thành công!');
      } catch (err: any) {
        toast.error(err.message || 'Gửi ảnh thất bại');
      }
      setActionMenuId(null);
      return;
    }

    // ===== PHOTOGRAPHY: Hủy/Từ chối lịch chụp → yêu cầu nhập lý do =====
    if (apiStatus === 'CANCELLED' && order?.bookingType === 'PHOTOGRAPHY') {
      const result = await Swal.fire({
        title: 'Từ chối / Hủy toàn bộ booking',
        html: `
          <p style="font-size: 13px; color: #6B7280; margin-bottom: 14px; line-height: 1.5;">
            Vui lòng cho khách hàng biết lý do bạn từ chối hoặc hủy lịch chụp này.
            Lý do sẽ được gửi trực tiếp đến khách hàng.
          </p>
        `,
        input: 'textarea',
        inputLabel: 'Lý do hủy (bắt buộc)',
        inputPlaceholder: 'VD: Tôi bận lịch vào ngày này / Thời tiết không phù hợp / ...',
        inputAttributes: {
          'aria-label': 'Lý do hủy',
          style: 'font-size: 13px; min-height: 80px;',
        },
        showCancelButton: true,
        confirmButtonColor: '#d32f2f',
        cancelButtonColor: '#9CA3AF',
        confirmButtonText: 'Xác nhận hủy đơn',
        cancelButtonText: 'Quay lại',
        background: 'white',
        inputValidator: (value) => {
          if (!value || !value.trim()) {
            return 'Bạn phải nhập lý do hủy để khách hàng biết!';
          }
          return null;
        },
      });

      if (!result.isConfirmed || !result.value) {
        setActionMenuId(null);
        return;
      }

      const reason = result.value.trim();
      try {
        await bookingsApi.cancel(_id, { reason });
        const displayStatus = statusDisplayMap['CANCELLED'] || 'Đã hủy';
        setOrders(prev => prev.map(o => (o._id === _id || o.id === _id) ? { ...o, status: displayStatus, rawStatus: 'CANCELLED' } : o));
        toast.success('Đã hủy lịch chụp. Lý do đã được gửi cho khách hàng.');
      } catch (err: any) {
        toast.error(err.message || 'Hủy đơn thất bại');
      }
      setActionMenuId(null);
      return;
    }

    // ===== PHOTOGRAPHY: Báo khách vắng mặt (No-Show) với Ảnh bằng chứng =====
    if (apiStatus === 'NO_SHOW') {
      let uploadedProofUrls: string[] = [];

      const result = await Swal.fire({
        title: '📸 Báo khách vắng mặt (No-Show)',
        html: `
          <div style="display: flex; flex-direction: column; align-items: flex-start; justify-content: center; padding: 6px 0; text-align: left;">
            <p style="font-size: 13px; color: #4B5563; margin-bottom: 14px; line-height: 1.5; width: 100%;">
              Vui lòng nhập mô tả chi tiết và tải ảnh bằng chứng (ảnh cuộc gọi, tin nhắn, ảnh check-in điểm hẹn) để đối soát khi khách vắng mặt. Tiền cọc sẽ được chuyển bồi thường cho bạn.
            </p>

            <label style="font-size: 12px; font-weight: 700; color: #374151; margin-bottom: 6px; width: 100%;">Lý do / Mô tả chi tiết (bắt buộc):</label>
            <textarea id="noshow-reason-input" style="width: 100%; height: 80px; padding: 8px 12px; border: 1px solid #D1D5DB; border-radius: 6px; font-size: 13px; margin-bottom: 14px; box-sizing: border-box;" placeholder="VD: Đã đứng chờ lúc 08:00 tại Chùa Linh Ứng đến 08:45 nhưng khách không tới, gọi 5 cuộc không nghe máy..."></textarea>

            <label style="font-size: 12px; font-weight: 700; color: #374151; margin-bottom: 6px; width: 100%;">Tải ảnh bằng chứng (ảnh màn hình cuộc gọi, tin nhắn, vị trí check-in):</label>
            <input type="file" id="noshow-proof-files" multiple accept="image/*" style="width: 100%; font-size: 12px; margin-bottom: 6px;" />
            <div id="noshow-upload-status" style="font-size: 11px; color: #059669; font-weight: 600; margin-top: 2px; width: 100%;"></div>
          </div>
        `,
        showCancelButton: true,
        confirmButtonColor: '#d32f2f',
        cancelButtonColor: '#9CA3AF',
        confirmButtonText: 'Gửi báo cáo & Thu cọc',
        cancelButtonText: 'Quay lại',
        didOpen: () => {
          const fileInput = document.getElementById('noshow-proof-files') as HTMLInputElement;
          const statusDiv = document.getElementById('noshow-upload-status') as HTMLDivElement;
          if (fileInput) {
            fileInput.onchange = async () => {
              const files = fileInput.files;
              if (!files || files.length === 0) return;
              statusDiv.innerText = '⏳ Đang tải ảnh bằng chứng...';
              uploadedProofUrls = [];
              for (let i = 0; i < files.length; i++) {
                const formData = new FormData();
                formData.append('file', files[i]);
                try {
                  const res: any = await bookingsApi.uploadEvidence(formData);
                  const uploadedUrl = res?.url || res?.data?.url;
                  if (uploadedUrl) {
                    uploadedProofUrls.push(uploadedUrl);
                  }
                } catch (e) { console.error('Upload proof err', e); }
              }
              statusDiv.innerText = `✓ Đã tải lên ${uploadedProofUrls.length} ảnh bằng chứng thành công!`;
            };
          }
        },
        preConfirm: () => {
          const reasonInput = (document.getElementById('noshow-reason-input') as HTMLTextAreaElement)?.value || '';
          if (!reasonInput.trim()) {
            Swal.showValidationMessage('Vui lòng nhập mô tả / lý do báo cáo vắng mặt!');
            return false;
          }
          return { reason: reasonInput.trim(), photos: uploadedProofUrls };
        }
      });

      if (!result.isConfirmed || !result.value) {
        setActionMenuId(null);
        return;
      }

      const { reason, photos } = result.value;
      try {
        await bookingsApi.cancel(_id, {
          reason: `[KHÁCH VẮNG MẶT - NO SHOW] ${reason}`,
          reportPhotos: photos
        });
        const fullReason = `[KHÁCH VẮNG MẶT - NO SHOW] ${reason}`;
        const displayStatus = statusDisplayMap['CANCELLED'] || 'Đã hủy';
        setOrders(prev => prev.map(o => (o._id === _id || o.id === _id) ? {
          ...o,
          status: displayStatus,
          rawStatus: 'CANCELLED',
          cancellation: { reason: fullReason, cancelledAt: new Date() },
          cancellationReason: fullReason,
        } : o));
        toast.success('Đã gửi báo cáo Khách vắng mặt thành công kèm ảnh bằng chứng. Tiền cọc sẽ được bồi thường cho bạn!');
      } catch (err: any) {
        toast.error(err.message || 'Báo cáo thất bại');
      }
      setActionMenuId(null);
      return;
    }

    if (apiStatus === 'PICKUP_PENDING') {
      let cccdData: any = null;
      try {
        cccdData = await httpClient.get(`/api/bookings/${_id}/customer-identity`);
      } catch {
        // ignore
      }
      const hasCccd = Boolean(cccdData?.hasIdentityCard);

      const result = await Swal.fire({
        title: 'Bàn giao trang phục',
        html: `
          <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 10px 0; width: 100%; box-sizing: border-box;">
            ${
              !hasCccd
                ? `
              <div style="background: #FFFBEB; border: 1.5px solid #FCD34D; border-radius: 8px; padding: 12px; margin-bottom: 14px; text-align: left; width: 100%; box-sizing: border-box;">
                <div style="font-weight: 700; color: #92400E; font-size: 13px; margin-bottom: 4px;">📌 Bước 1: Chụp/Tải CCCD khách tại quầy (bắt buộc)</div>
                <div style="font-size: 11px; color: #78350F; margin-bottom: 10px;">Chụp trực tiếp tại quầy khi khách đến nhận áo (bảo mật theo quy chế Sàn TàGo).</div>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">
                  <div>
                    <label style="font-size: 11px; font-weight: 700; color: #374151;">Mặt trước CCCD *</label>
                    <input id="quick-cccd-front" type="file" accept="image/*" capture="environment" style="font-size: 11px; width: 100%; margin-top: 2px;" />
                  </div>
                  <div>
                    <label style="font-size: 11px; font-weight: 700; color: #374151;">Mặt sau CCCD</label>
                    <input id="quick-cccd-back" type="file" accept="image/*" capture="environment" style="font-size: 11px; width: 100%; margin-top: 2px;" />
                  </div>
                </div>
                <label style="display: flex; align-items: flex-start; gap: 6px; margin-top: 8px; font-size: 11px; color: #78350F; cursor: pointer;">
                  <input id="quick-cccd-consent" type="checkbox" style="margin-top: 2px;" />
                  <span>Xác nhận khách hàng đã đồng ý chụp/mã hóa CCCD (AES-256-GCM, tự hủy sau 24h hoàn tất) theo NĐ 13/2023/NĐ-CP.</span>
                </label>
              </div>
              <div style="font-weight: 700; color: #1E293B; font-size: 13px; margin-bottom: 6px; text-align: left; width: 100%;">
                📌 Bước 2: Tải lên ảnh bàn giao áo dài (tình trạng thực tế)
              </div>
            `
                : `
              <div style="background: #F0FDF4; border: 1px solid #BBF7D0; border-radius: 8px; padding: 8px 12px; margin-bottom: 14px; width: 100%; box-sizing: border-box; font-size: 12px; color: #166534; display: flex; align-items: center; gap: 6px;">
                ✓ Đã có ảnh CCCD của khách thuê (${cccdData?.idNumberMasked || 'Đã mã hóa bảo mật'})
              </div>
            `
            }
            <p style="font-size: 13px; color: #6B7280; margin-bottom: 18px; text-align: center; line-height: 1.5; max-width: 360px;">
              Ảnh chụp rõ nét tình trạng tổng thể, cổ áo, tà áo và các chi tiết quan trọng lúc giao hàng làm bằng chứng đối soát.
            </p>
            <label for="handover-file-input" style="
              width: 100%;
              max-width: 320px;
              height: 130px;
              border: 2px dashed #D1D5DB;
              border-radius: 12px;
              background-color: #F9FAFB;
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: center;
              cursor: pointer;
              transition: all 0.2s ease-in-out;
              gap: 8px;
              padding: 16px;
              box-sizing: border-box;
            "
            onmouseover="this.style.borderColor='var(--color-primary-dark)'; this.style.backgroundColor='#FFFDF9';"
            onmouseout="this.style.borderColor='#D1D5DB'; this.style.backgroundColor='#F9FAFB';"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#8C827A" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
              <span style="font-size: 13px; font-weight: 700; color: #4B5563; margin-top: 4px;">Tải lên ảnh bàn giao</span>
              <span style="font-size: 11px; color: #9CA3AF;">Hỗ trợ nhiều hình ảnh JPG, PNG, WEBP</span>
              <input type="file" id="handover-file-input" multiple accept="image/*" style="display: none;" />
            </label>
            <div id="handover-preview-container" style="
              display: flex;
              gap: 10px;
              flex-wrap: wrap;
              justify-content: center;
              margin-top: 20px;
              width: 100%;
              max-width: 360px;
            "></div>
          </div>
        `,
        showCancelButton: true,
        confirmButtonColor: 'var(--color-primary-dark)',
        cancelButtonColor: '#9CA3AF',
        confirmButtonText: 'Xác nhận Bàn giao',
        cancelButtonText: 'Hủy',
        background: 'white',
        didOpen: () => {
          const fileInput = document.getElementById('handover-file-input') as HTMLInputElement;
          const previewContainer = document.getElementById('handover-preview-container') as HTMLDivElement;
          (window as any).__handoverRawFiles = [];
          if (fileInput && previewContainer) {
            fileInput.addEventListener('change', async (e: any) => {
              const files = e.target.files;
              if (!files || files.length === 0) return;
              (window as any).__handoverRawFiles = Array.from(files);
              previewContainer.innerHTML = '<span style="font-size: 12px; color: #8C827A; font-weight: 600;">⏳ Đang tải ảnh...</span>';

              const uploadedUrls: string[] = [];
              try {
                for (let i = 0; i < files.length; i++) {
                  const formData = new FormData();
                  formData.append('file', files[i]);
                  const res: any = await bookingsApi.uploadReference(formData);
                  if (res.url) uploadedUrls.push(res.url);
                }

                previewContainer.innerHTML = '';
                uploadedUrls.forEach(url => {
                  const wrapper = document.createElement('div');
                  wrapper.style.position = 'relative';
                  wrapper.style.width = '64px';
                  wrapper.style.height = '64px';
                  wrapper.style.borderRadius = '8px';
                  wrapper.style.overflow = 'hidden';
                  wrapper.style.boxShadow = '0 2px 8px rgba(0,0,0,0.06)';
                  wrapper.style.border = '1px solid #E5E7EB';

                  const img = document.createElement('img');
                  img.src = url.startsWith('http') ? url : `${API_BASE_URL}${url}`;
                  img.style.width = '100%';
                  img.style.height = '100%';
                  img.style.objectFit = 'cover';
                  img.className = 'handover-uploaded-img';
                  img.dataset.url = url;

                  wrapper.appendChild(img);
                  previewContainer.appendChild(wrapper);
                });
              } catch (err) {
                previewContainer.innerHTML = '<span style="font-size: 12px; color: #C0392B; font-weight: 600;">❌ Tải ảnh thất bại!</span>';
              }
            });
          }
        },
        preConfirm: () => {
          if (!hasCccd) {
            const frontInput = document.getElementById('quick-cccd-front') as HTMLInputElement | null;
            if (!frontInput?.files?.[0]) {
              Swal.showValidationMessage('Vui lòng chụp hoặc tải ít nhất ảnh mặt trước CCCD của khách tại quầy (Bước 1)!');
              return false;
            }
            const consentInput = document.getElementById('quick-cccd-consent') as HTMLInputElement | null;
            if (!consentInput?.checked) {
              Swal.showValidationMessage('Vui lòng tích xác nhận khách hàng đã đồng ý xử lý/mã hóa CCCD theo NĐ 13/2023/NĐ-CP!');
              return false;
            }
          }
          const imgs = document.querySelectorAll('.handover-uploaded-img');
          const urls: string[] = [];
          imgs.forEach((img: any) => {
            if (img.dataset.url) urls.push(img.dataset.url);
          });
          if (urls.length === 0) {
            Swal.showValidationMessage('Vui lòng tải lên ít nhất 1 hình ảnh bàn giao!');
            return false;
          }
          const frontCccdFile = (document.getElementById('quick-cccd-front') as HTMLInputElement | null)?.files?.[0] || null;
          const backCccdFile = (document.getElementById('quick-cccd-back') as HTMLInputElement | null)?.files?.[0] || null;
          return { urls, frontCccdFile, backCccdFile };
        }
      });

      if (!result.isConfirmed || !result.value) {
        delete (window as any).__handoverRawFiles;
        setActionMenuId(null);
        return;
      }

      const { urls: handoverPhotos, frontCccdFile, backCccdFile } = result.value;
      const rawHandoverFiles: File[] = (window as any).__handoverRawFiles || [];
      delete (window as any).__handoverRawFiles;

      if (frontCccdFile || backCccdFile) {
        try {
          const cccdForm = new FormData();
          cccdForm.append('consentAccepted', 'true');
          cccdForm.append('consentVersion', 'ND13-2023-COUNTER-V1');
          if (frontCccdFile) cccdForm.append('front', frontCccdFile);
          if (backCccdFile) cccdForm.append('back', backCccdFile);
          await httpClient.post(`/api/bookings/${_id}/customer-identity`, cccdForm);
        } catch (cErr: any) {
          toast.error(cErr?.response?.data?.message || cErr?.message || 'Không thể lưu CCCD khách tại quầy.');
          setActionMenuId(null);
          return;
        }
      }

      const targetOrder = orders.find((o) => o._id === _id || o.id === _id);
      const isRentalOrder =
        (targetOrder as any)?.bookingType === 'AODAI_RENTAL' ||
        (targetOrder as any)?.bookingType === 'AoDaiRental' ||
        (targetOrder as any)?.bookingType === 'RENTAL' ||
        (targetOrder as any)?.category === 'rental' ||
        (targetOrder as any)?.category === 'AODAI_RENTAL' ||
        ((targetOrder as any)?.productName && (targetOrder as any).productName.toLowerCase().includes('áo dài')) ||
        ((targetOrder as any)?.serviceType && (targetOrder as any).serviceType.toLowerCase().includes('áo dài')) ||
        (targetOrder?.items || []).some((it: any) => it.itemType === 'PRODUCT' || it.productId || it.rentalFulfillment);

      if (isRentalOrder) {
        try {
          const rentalItems = (targetOrder?.items || []).filter(
            (it: any) => it.itemType === 'PRODUCT' || it.productId || it.rentalFulfillment
          );
          const targetItem = rentalItems[0] || targetOrder?.items?.[0];
          if (!targetItem?._id) {
            throw new Error('Không tìm thấy sản phẩm áo dài trong đơn hàng.');
          }

          // 1. Nếu item chưa READY_FOR_PICKUP (đang PENDING), mark ready trước
          try {
            await httpClient.post(`/bookings/${_id}/items/${targetItem._id}/rental/ready`, {});
          } catch {
            // Đã ready trước đó thì tiếp tục
          }

          // 2. Upload ảnh bằng chứng vào rental evidence
          let fileIds: string[] = [];
          if (rawHandoverFiles.length > 0) {
            const formData = new FormData();
            rawHandoverFiles.forEach((file) => formData.append('images', file));
            const evRes = await httpClient.post<{ files: { fileId: string }[] }>(
              `/bookings/${_id}/items/${targetItem._id}/rental/evidence`,
              formData
            );
            fileIds = (evRes.files || []).map((f) => f.fileId);
          }

          // 3. Gọi endpoint bàn giao áo dài (picked-up)
          await httpClient.post(`/bookings/${_id}/items/${targetItem._id}/rental/picked-up`, {
            fileIds,
          });

          toast.success('Bàn giao áo dài thành công! Đơn hàng đã chuyển sang trạng thái Đang thuê.');
          await fetchOrders(true, true);
        } catch (err: any) {
          toast.error(err?.response?.data?.message || err.message || 'Bàn giao thất bại');
        }
        setActionMenuId(null);
        return;
      }

      try {
        await bookingsApi.updateStatus(_id, { status: apiStatus, handoverPhotos });
        const displayStatus = statusDisplayMap[apiStatus] || apiStatus;
        setOrders(prev => prev.map(o => (o._id === _id || o.id === _id) ? { ...o, status: displayStatus, rawStatus: apiStatus, handoverPhotos } : o));
        toast.success(`Đã bàn giao và cập nhật trạng thái đơn hàng thành "${displayStatus}"!`);
      } catch (err: any) {
        toast.error(err.message || 'Cập nhật trạng thái thất bại');
      }
      setActionMenuId(null);
      return true;
    }

    if (apiStatus === 'SESSION_START' || apiStatus === 'SESSION_COMPLETE') {
      try {
        await bookingsApi.updateStatus(_id, { status: 'IN_PROGRESS' });
        await fetchOrders(true, true);
        toast.success(
          apiStatus === 'SESSION_START'
            ? 'Đã bắt đầu buổi chụp.'
            : 'Đã hoàn tất buổi chụp. Bạn có thể bắt đầu buổi kế tiếp.',
        );
      } catch (err: any) {
        toast.error(err.message || 'Cập nhật buổi chụp thất bại');
      }
      setActionMenuId(null);
      return true;
    }
    try {
      await bookingsApi.updateStatus(_id, { status: apiStatus });
      const displayStatus = statusDisplayMap[apiStatus] || apiStatus;
      setOrders(prev => prev.map(o => (o._id === _id || o.id === _id) ? { ...o, status: displayStatus, rawStatus: apiStatus } : o));
      if (fetchOrders) {
        await fetchOrders(true, true);
      }
      toast.success(`Đã cập nhật trạng thái đơn hàng thành "${displayStatus}"!`);
    } catch (err: any) {
      toast.error(err.message || 'Cập nhật trạng thái thất bại');
      throw err;
    }
    setActionMenuId(null);
    return true;
  };

  const resolveRescheduleRequest = async (order: Order, item: any, approved: boolean) => {
    const result = await Swal.fire({
      title: approved ? 'Duyệt yêu cầu đổi lịch?' : 'Từ chối yêu cầu đổi lịch?',
      text: approved
        ? 'Lịch chỉ được cập nhật nếu thời gian đề xuất vẫn còn trống tại thời điểm duyệt.'
        : 'Bạn có thể ghi chú để khách hiểu lý do từ chối.',
      input: 'textarea',
      inputLabel: approved ? 'Ghi chú cho khách (không bắt buộc)' : 'Lý do từ chối (không bắt buộc)',
      inputPlaceholder: 'Nhập ghi chú...',
      showCancelButton: true,
      confirmButtonText: approved ? 'Duyệt đổi lịch' : 'Từ chối yêu cầu',
      cancelButtonText: 'Hủy',
      confirmButtonColor: approved ? '#1E7A46' : '#C0392B',
    });
    if (!result.isConfirmed) return;

    try {
      await bookingsApi.resolveReschedule(order._id, item._id, {
        approved,
        note: typeof result.value === 'string' && result.value.trim() ? result.value.trim() : undefined,
      });
      toast.success(approved ? 'Đã duyệt yêu cầu đổi lịch.' : 'Đã từ chối yêu cầu đổi lịch.');
      setActionMenuId(null);
      await fetchOrders();
    } catch (error: any) {
      toast.error(error?.message || 'Không thể xử lý yêu cầu đổi lịch.');
    }
  };

  return { resolveRescheduleRequest, changeOrderStatus };
}
