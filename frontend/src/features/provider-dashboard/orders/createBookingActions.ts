import Swal from 'sweetalert2';
import type { useToast } from '../../../components/feedback/Toast';
import { API_BASE_URL } from '../../../config/env';
import { bookingsApi } from '../api/providerDashboardApi';
import { statusDisplayMap } from '../constants';
import type { Order } from '../types';
import type { useProviderOrderState } from './useProviderOrderState';
import { httpClient } from '../../../services/httpClient';
import { staffApi } from '../staff/staffApi';
import {
  formatCheckInDistance,
  getActivePhotoshootSchedules,
  getPrimaryPhotoshootSchedule,
  resolveScheduleExecutionMode,
} from './utils/photoshootHelpers';
import {
  extractHandoverIdentityState,
  formatIdentityWarning,
  getHandoverIdentityBadge,
} from '../../../components/identity/identityStatusHelper';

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

function getOptionalBrowserCoords(): Promise<{ latitude?: number; longitude?: number }> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve({});
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({}), 3000);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        clearTimeout(timer);
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        });
      },
      () => {
        clearTimeout(timer);
        resolve({});
      },
      { enableHighAccuracy: true, timeout: 2800, maximumAge: 60000 },
    );
  });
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
          const ownerSelfAvail = avail.ownerSelfAvailable !== false;
          const firstFreeId = freeStaff[0]?.staffId ?? (ownerSelfAvail ? '__OWNER_SELF__' : '');
          const canConfirmAny = freeStaff.length > 0 || ownerSelfAvail;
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
              const unlinkedNote =
                st.hasLinkedAccount === false
                  ? `<div style="font-size:11px;color:#B45309;font-weight:600;margin-top:2px;">Chưa có TK Cổng Thợ · Studio xác nhận thay khi chụp</div>`
                  : '';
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
                      ${unlinkedNote}
                    </div>
                  </div>
                  ${badgeHtml}
                </label>
              `;
            })
            .join('');

          const ownerSelfChecked = firstFreeId === '__OWNER_SELF__';
          const ownerSelfCardHtml = `
            <label
              class="tago-approve-staff-card"
              style="
                display:flex;align-items:center;justify-content:space-between;gap:10px;
                padding:11px 13px;border-radius:11px;
                border:1.5px solid ${ownerSelfChecked ? '#8E1B2E' : '#E7DAC9'};
                background:${ownerSelfAvail ? (ownerSelfChecked ? '#FFF8F9' : '#FFFFFF') : '#F8FAFC'};
                opacity:${ownerSelfAvail ? '1' : '0.62'};
                cursor:${ownerSelfAvail ? 'pointer' : 'not-allowed'};
                transition:border-color 0.15s ease, background 0.15s ease;
              "
            >
              <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                <input
                  type="radio"
                  name="approve-staff-pick"
                  value="__OWNER_SELF__"
                  data-staff-name="Chủ Studio trực tiếp chụp"
                  ${ownerSelfChecked ? 'checked' : ''}
                  ${ownerSelfAvail ? '' : 'disabled'}
                  style="accent-color:#8E1B2E;width:16px;height:16px;flex-shrink:0;"
                />
                <div style="width:34px;height:34px;border-radius:999px;background:#EFF6FF;color:#1D4ED8;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px;flex-shrink:0;">
                  C
                </div>
                <div style="min-width:0;text-align:left;">
                  <div style="font-size:13.5px;font-weight:750;color:#231F20;">
                    Chủ Studio trực tiếp chụp ca này
                  </div>
                  <div style="font-size:12px;color:#6B5E54;">Bạn tự check-in ảnh &amp; thực hiện buổi chụp</div>
                </div>
              </div>
              ${
                ownerSelfAvail
                  ? `<span style="font-size:11px;font-weight:700;color:#1D4ED8;background:#EFF6FF;border:1px solid #BFDBFE;padding:3px 9px;border-radius:999px;white-space:nowrap;">Chủ chụp</span>`
                  : `<span style="font-size:11px;font-weight:700;color:#B91C1C;background:#FEF2F2;border:1px solid #FECACA;padding:3px 9px;border-radius:999px;white-space:nowrap;">${escapeHtml(avail.ownerSelfConflictReason || 'Trùng lịch')}</span>`
              }
            </label>
          `;

          const emptyAvailWarning =
            freeStaff.length === 0
              ? `<div style="background:#FFFBEB;border:1px solid #FDE68A;color:#92400E;border-radius:10px;padding:10px 12px;font-size:12.5px;line-height:1.45;">
                   Hiện không có thợ chụp nào rảnh trong khung giờ này. Bạn có thể chọn <strong>Chủ Studio trực tiếp chụp ca này</strong> hoặc kiểm tra lại lịch.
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
                  Chọn <strong>1 thợ chụp đang rảnh</strong> hoặc chọn <strong>Chủ Studio trực tiếp chụp</strong>. Thông tin sẽ đồng bộ ngay với khách hàng và Cổng Thợ chụp.
                </p>
                ${emptyAvailWarning}
                <div id="tago-approve-staff-list" style="display:flex;flex-direction:column;gap:8px;max-height:290px;overflow-y:auto;padding-right:2px;">
                  ${staffCardsHtml}
                  ${ownerSelfCardHtml}
                </div>
              </div>
            `,
            showCancelButton: true,
            showConfirmButton: canConfirmAny,
            confirmButtonText: 'Xác nhận & Phân công',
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
                Swal.showValidationMessage('Vui lòng chọn thợ chụp hoặc chế độ Chủ Studio trực tiếp chụp.');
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

          const isOwnerSelfPick = pickResult.value.staffId === '__OWNER_SELF__';
          if (isOwnerSelfPick) {
            await bookingsApi.updateStatus(_id, {
              status: 'CONFIRMED',
              executionMode: 'OWNER_SELF',
            });
          } else {
            await bookingsApi.updateStatus(_id, {
              status: 'CONFIRMED',
              assignedStaffId: pickResult.value.staffId,
            });
          }

          const pickedStaff = !isOwnerSelfPick
            ? staffList.find((s) => s.staffId === pickResult.value.staffId)
            : null;
          const displayStatus = statusDisplayMap.CONFIRMED || 'CONFIRMED';
          setOrders((prev) =>
            prev.map((o) => {
              if (o._id !== _id && o.id !== _id) return o;
              const nextSchedules = Array.isArray(o.schedules)
                ? o.schedules.map((sch: any) => {
                    const isPhotoSch = !sch?.scheduleType || sch.scheduleType === 'PHOTOSHOOT';
                    const isActiveSch = !['CANCELLED', 'EXPIRED', 'RESCHEDULED'].includes(
                      String(sch?.status || '').toUpperCase(),
                    );
                    if (!isPhotoSch || !isActiveSch) return sch;
                    if (isOwnerSelfPick) {
                      return {
                        ...sch,
                        executionMode: 'OWNER_SELF',
                        assignedStaffId: null,
                        assignedStaffSnapshot: null,
                      };
                    }
                    return {
                      ...sch,
                      executionMode: pickedStaff?.linkedUserId ? 'ASSIGNED_STAFF' : 'OWNER_SELF',
                      assignedStaffId: pickResult.value.staffId,
                      assignedStaffSnapshot: pickedStaff
                        ? {
                            name: pickedStaff.name,
                            phone: pickedStaff.phone,
                            avatarUrl: pickedStaff.avatarUrl ?? null,
                            specialty: pickedStaff.specialty ?? null,
                            linkedUserId: pickedStaff.linkedUserId ?? null,
                          }
                        : sch.assignedStaffSnapshot,
                    };
                  })
                : o.schedules;
              return {
                ...o,
                status: displayStatus,
                rawStatus: 'CONFIRMED',
                schedules: nextSchedules,
              };
            }),
          );
          if (fetchOrders) {
            await fetchOrders(true, true);
          }
          toast.success(
            isOwnerSelfPick
              ? 'Đã chấp nhận lịch chụp (Chủ Studio trực tiếp phụ trách)!'
              : `Đã chấp nhận lịch chụp và phân công thợ ${pickResult.value.staffName}!`,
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
      if (order?.bookingType === 'PHOTOGRAPHY') {
        const activeSchedules = getActivePhotoshootSchedules(order.schedules);
        const missingFinish = activeSchedules.filter((s: any) => !s?.shootFinishedAt);
        if (missingFinish.length > 0) {
          const hasAssignedMissing = missingFinish.some(
            (s: any) => resolveScheduleExecutionMode(s) === 'ASSIGNED_STAFF',
          );
          toast.error(
            hasAssignedMissing
              ? 'Thợ chụp chưa bấm Check-out xong chụp. Hãy chờ thợ Check-out hoặc bấm "Báo xong thay (Khẩn cấp)" trước khi bàn giao ảnh.'
              : 'Vui lòng bấm "Kết thúc buổi chụp" trước khi bàn giao ảnh cho khách hàng.',
          );
          setActionMenuId(null);
          return false;
        }
      }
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
      const cccdState = extractHandoverIdentityState(cccdData, order);
      const cccdBadge = getHandoverIdentityBadge(cccdData, order);
      const quickOcrWarn =
        cccdState.hasIdentityCard && cccdState.ocrWarnings.length > 0 && !cccdState.isCounterVerified
          ? `<div style="margin-top:5px;font-size:11px;color:#9A3412;"><strong>Lưu ý khi đối chiếu:</strong> ${cccdState.ocrWarnings.map((w) => escapeHtml(formatIdentityWarning(w))).join(' • ')}</div>`
          : '';
      const quickProxyBanner =
        cccdState.pickupAuthorization?.status === 'REJECTED'
          ? `<div style="background:#FEF2F2;border:1.5px solid #EF4444;border-radius:8px;padding:9px 11px;margin-bottom:12px;width:100%;box-sizing:border-box;font-size:12px;color:#991B1B;text-align:left;"><strong>⛔ CẢNH BÁO:</strong> Chính chủ đã <strong>TỪ CHỐI</strong> yêu cầu nhận hộ (${escapeHtml(cccdState.pickupAuthorization.proxyFullName || '')}). Không bàn giao trang phục!</div>`
          : cccdState.isProxyApproved && cccdState.pickupAuthorization
            ? `<div style="background:#ECFDF5;border:1px solid #6EE7B7;border-radius:8px;padding:8px 11px;margin-bottom:12px;width:100%;box-sizing:border-box;font-size:12px;color:#065F46;text-align:left;">✓ Chính chủ đã ủy quyền nhận hộ: <strong>${escapeHtml(cccdState.pickupAuthorization.proxyFullName || '')}</strong> (${escapeHtml(cccdState.pickupAuthorization.proxyPhone || '')}).</div>`
            : '';

      const result = await Swal.fire({
        title: 'Bàn giao trang phục',
        html: `
          <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 10px 0; width: 100%; box-sizing: border-box;">
            ${
              !cccdState.hasIdentityCard
                ? `
              <div style="background: #FFFBEB; border: 1px solid #FDE68A; border-radius: 8px; padding: 10px 12px; margin-bottom: 12px; text-align: left; width: 100%; box-sizing: border-box; font-size: 12px; color: #92400E; line-height: 1.45;">
                <strong>⚠️ Khách chưa tải ảnh CCCD trên ứng dụng.</strong> Vui lòng nhắc khách tự tải ở mục <em>Lịch của tôi</em>. Sau khi gửi ảnh bàn giao, cửa hàng mở chi tiết đơn để đối chiếu bản gốc và bấm xác nhận.
              </div>
            `
                : `
              <div style="background: ${cccdBadge.bg}; border: 1px solid ${cccdBadge.border}; border-radius: 8px; padding: 9px 12px; margin-bottom: 12px; width: 100%; box-sizing: border-box; font-size: 12px; color: ${cccdBadge.color}; text-align: left; line-height: 1.45;">
                <div><strong>${escapeHtml(cccdBadge.label)}</strong>${cccdState.maskedId ? ` (${escapeHtml(cccdState.maskedId)})` : ''}</div>
                ${quickOcrWarn}
                ${!cccdState.isCounterVerified ? '<div style="margin-top:4px;font-size:11px;opacity:0.9;">Sau khi chuyển sang Chờ nhận đồ, mở chi tiết đơn để bấm <strong>"Xác nhận đã đối chiếu bản gốc"</strong> trước khi khách nhận áo.</div>' : ''}
              </div>
            `
            }
            ${quickProxyBanner}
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
          const imgs = document.querySelectorAll('.handover-uploaded-img');
          const urls: string[] = [];
          imgs.forEach((img: any) => {
            if (img.dataset.url) urls.push(img.dataset.url);
          });
          if (urls.length === 0) {
            Swal.showValidationMessage('Vui lòng tải lên ít nhất 1 hình ảnh bàn giao!');
            return false;
          }
          return { urls };
        }
      });

      if (!result.isConfirmed || !result.value) {
        delete (window as any).__handoverRawFiles;
        setActionMenuId(null);
        return;
      }

      const { urls: handoverPhotos } = result.value;
      const rawHandoverFiles: File[] = (window as any).__handoverRawFiles || [];
      delete (window as any).__handoverRawFiles;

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

    if (apiStatus === 'SESSION_START' || apiStatus === 'SESSION_START_OVERRIDE') {
      const isPurePhoto = order?.bookingType === 'PHOTOGRAPHY';
      const primarySchedule = getPrimaryPhotoshootSchedule(order?.schedules);
      const execMode = resolveScheduleExecutionMode(primarySchedule);

      if (isPurePhoto) {
        const needsPhotoUpload =
          apiStatus === 'SESSION_START_OVERRIDE' ||
          !primarySchedule?.checkedInAt ||
          !primarySchedule?.checkInPhotoUrl;

        if (needsPhotoUpload) {
          const isEmergency =
            apiStatus === 'SESSION_START_OVERRIDE' || execMode === 'ASSIGNED_STAFF';
          const photoRes = await Swal.fire({
            title: isEmergency
              ? 'Xác nhận check-in & bắt đầu thay thợ (Khẩn cấp)'
              : 'Check-in điểm hẹn & Bắt đầu buổi chụp',
            html: `
              <div style="display:flex;flex-direction:column;gap:12px;text-align:left;padding:4px 0;">
                <p style="margin:0;font-size:13px;color:#475569;line-height:1.5;">
                  ${
                    isEmergency
                      ? 'Thợ chụp phụ trách chưa gửi ảnh check-in tại điểm hẹn. Để bắt đầu thay (trường hợp mất mạng / hỏng máy), vui lòng tải lên <strong>1 ảnh bằng chứng hiện trường</strong> và nhập <strong>lý do</strong>.'
                      : 'Tải lên hoặc chụp <strong>1 ảnh xác nhận đã đến điểm hẹn</strong> để ghi nhận bằng chứng Check-in và bắt đầu buổi chụp ngay.'
                  }
                </p>
                <label for="owner-checkin-photo-input" style="
                  width:100%;padding:16px 12px;border:2px dashed #F3C4D5;border-radius:12px;
                  background:#FFF5F8;display:flex;flex-direction:column;align-items:center;
                  justify-content:center;gap:4px;cursor:pointer;box-sizing:border-box;
                ">
                  <span style="font-size:13px;font-weight:700;color:#8E1B2E;">📷 Chọn / Chụp ảnh xác nhận điểm hẹn</span>
                  <span style="font-size:11px;color:#64748B;">Hỗ trợ JPG, PNG, WEBP</span>
                  <input type="file" id="owner-checkin-photo-input" accept="image/*" capture="environment" style="display:none;" />
                </label>
                <div id="owner-checkin-photo-preview" style="display:flex;justify-content:center;"></div>
                ${
                  isEmergency
                    ? `<div style="display:flex;flex-direction:column;gap:4px;">
                         <label for="owner-checkin-override-reason" style="font-size:12px;font-weight:700;color:#1E293B;">Lý do xác nhận thay thợ (bắt buộc)</label>
                         <textarea id="owner-checkin-override-reason" rows="2" placeholder="VD: Thợ bị lỗi mạng tại điểm chụp, chủ Studio xác nhận thay..." style="width:100%;padding:8px 10px;border:1px solid #CBD5E1;border-radius:8px;font-size:12.5px;box-sizing:border-box;"></textarea>
                       </div>`
                    : `<div style="display:flex;flex-direction:column;gap:4px;">
                         <label for="owner-checkin-note" style="font-size:12px;font-weight:700;color:#1E293B;">Ghi chú hiện trường (tùy chọn)</label>
                         <input type="text" id="owner-checkin-note" placeholder="VD: Đã có mặt tại cổng Ngọ Môn..." style="width:100%;padding:8px 10px;border:1px solid #CBD5E1;border-radius:8px;font-size:12.5px;box-sizing:border-box;" />
                       </div>`
                }
              </div>
            `,
            showCancelButton: true,
            confirmButtonColor: '#8E1B2E',
            cancelButtonColor: '#9CA3AF',
            confirmButtonText: isEmergency
              ? 'Xác nhận thay & Bắt đầu'
              : 'Check-in & Bắt đầu chụp',
            cancelButtonText: 'Hủy',
            didOpen: () => {
              const fileInput = document.getElementById('owner-checkin-photo-input') as HTMLInputElement;
              const previewEl = document.getElementById('owner-checkin-photo-preview') as HTMLDivElement;
              if (!fileInput || !previewEl) return;
              fileInput.addEventListener('change', async (e: any) => {
                const file = e.target.files?.[0];
                if (!file) return;
                previewEl.innerHTML = '<span style="font-size:12px;color:#8E1B2E;font-weight:600;">⏳ Đang tải ảnh...</span>';
                try {
                  const formData = new FormData();
                  formData.append('file', file);
                  const res: any = await bookingsApi.uploadReference(formData);
                  if (!res?.url) throw new Error('Không nhận được URL ảnh');
                  const resolved = res.url.startsWith('http') ? res.url : `${API_BASE_URL}${res.url}`;
                  previewEl.innerHTML = `<img id="owner-checkin-uploaded-img" data-url="${escapeHtml(res.url)}" src="${escapeHtml(resolved)}" alt="Ảnh check-in" style="max-height:160px;border-radius:10px;border:2px solid #8E1B2E;object-fit:cover;" />`;
                } catch {
                  previewEl.innerHTML = '<span style="font-size:12px;color:#DC2626;font-weight:600;">❌ Tải ảnh thất bại! Vui lòng thử lại.</span>';
                }
              });
            },
            preConfirm: () => {
              const uploaded = document.getElementById('owner-checkin-uploaded-img') as HTMLImageElement | null;
              const photoUrl = uploaded?.dataset?.url?.trim() || '';
              if (!photoUrl) {
                Swal.showValidationMessage('Vui lòng chụp hoặc tải lên 1 ảnh xác nhận tại điểm hẹn.');
                return false;
              }
              if (isEmergency) {
                const reasonInput = document.getElementById('owner-checkin-override-reason') as HTMLTextAreaElement | null;
                const reason = reasonInput?.value?.trim() || '';
                if (!reason) {
                  Swal.showValidationMessage('Vui lòng nhập lý do xác nhận thay thợ.');
                  return false;
                }
                return { photoUrl, overrideReason: reason, note: undefined };
              }
              const noteInput = document.getElementById('owner-checkin-note') as HTMLInputElement | null;
              return { photoUrl, overrideReason: undefined, note: noteInput?.value?.trim() || undefined };
            },
          });

          if (!photoRes.isConfirmed || !photoRes.value) {
            setActionMenuId(null);
            return false;
          }

          try {
            const coords = await getOptionalBrowserCoords();
            await bookingsApi.updateStatus(_id, {
              status: 'IN_PROGRESS',
              checkInPhotoUrl: photoRes.value.photoUrl,
              ...(photoRes.value.note ? { note: photoRes.value.note } : {}),
              ...(isEmergency
                ? {
                    overrideStaffGate: true,
                    overrideReason: photoRes.value.overrideReason,
                  }
                : {}),
              ...coords,
            });
            await fetchOrders(true, true);
            toast.success('Đã ghi nhận check-in & bắt đầu buổi chụp!');
          } catch (err: any) {
            toast.error(err?.message || 'Cập nhật buổi chụp thất bại');
          }
          setActionMenuId(null);
          return true;
        }

        // ASSIGNED_STAFF already has check-in photo: review & start
        const staffName = primarySchedule?.assignedStaffSnapshot?.name || 'Thợ chụp phụ trách';
        const distInfo = formatCheckInDistance(primarySchedule?.checkInDistanceMeters);
        const photoSrc = primarySchedule.checkInPhotoUrl.startsWith('http')
          ? primarySchedule.checkInPhotoUrl
          : `${API_BASE_URL}${primarySchedule.checkInPhotoUrl}`;
        const checkedTime = primarySchedule?.checkedInAt
          ? new Date(primarySchedule.checkedInAt).toLocaleString('vi-VN', {
              hour: '2-digit',
              minute: '2-digit',
              day: '2-digit',
              month: '2-digit',
              timeZone: 'Asia/Ho_Chi_Minh',
            })
          : '';
        const verifyRes = await Swal.fire({
          title: 'Xác nhận ảnh check-in & Bắt đầu chụp',
          html: `
            <div style="display:flex;flex-direction:column;gap:10px;text-align:left;">
              <div style="font-size:13px;color:#334155;">
                <strong>${escapeHtml(staffName)}</strong> đã check-in lúc <strong>${escapeHtml(checkedTime)}</strong>
              </div>
              ${
                distInfo
                  ? `<div style="display:inline-flex;align-self:flex-start;padding:3px 10px;border-radius:999px;font-size:11.5px;font-weight:700;background:${distInfo.isFar ? '#FEF2F2' : '#ECFDF5'};color:${distInfo.isFar ? '#B91C1C' : '#047857'};">
                       📍 ${escapeHtml(distInfo.text)}
                     </div>`
                  : ''
              }
              <img src="${escapeHtml(photoSrc)}" alt="Ảnh check-in thợ chụp" style="width:100%;max-height:220px;object-fit:cover;border-radius:10px;border:1px solid #E2E8F0;" />
              <div style="font-size:12px;color:#64748B;">Nếu ảnh chưa đúng điểm hẹn, bấm Hủy và chọn "Yêu cầu check-in lại" ở thẻ Điều phối thợ.</div>
            </div>
          `,
          showCancelButton: true,
          confirmButtonColor: '#8E1B2E',
          cancelButtonColor: '#9CA3AF',
          confirmButtonText: 'Xác nhận & Bắt đầu buổi chụp',
          cancelButtonText: 'Đóng',
        });
        if (!verifyRes.isConfirmed) {
          setActionMenuId(null);
          return false;
        }
      }

      try {
        await bookingsApi.updateStatus(_id, { status: 'IN_PROGRESS' });
        await fetchOrders(true, true);
        toast.success('Đã bắt đầu buổi chụp.');
      } catch (err: any) {
        toast.error(err?.message || 'Cập nhật buổi chụp thất bại');
      }
      setActionMenuId(null);
      return true;
    }

    if (apiStatus === 'FINISH_SHOOT' || apiStatus === 'FINISH_SHOOT_OVERRIDE') {
      const activeSchedules = getActivePhotoshootSchedules(order?.schedules);
      const targets = activeSchedules.filter((s: any) => !s?.shootFinishedAt);
      if (targets.length === 0) {
        toast.info('Buổi chụp đã được đánh dấu hoàn thành trước đó.');
        setActionMenuId(null);
        return false;
      }
      const needsOverride =
        apiStatus === 'FINISH_SHOOT_OVERRIDE' ||
        targets.some((s: any) => resolveScheduleExecutionMode(s) === 'ASSIGNED_STAFF');

      const finishRes = await Swal.fire({
        title: needsOverride
          ? 'Xác nhận kết thúc thay thợ (Khẩn cấp)'
          : 'Kết thúc buổi chụp',
        html: needsOverride
          ? `<p style="font-size:13px;color:#475569;margin:0;text-align:left;line-height:1.5;">Thợ chụp chưa bấm Check-out xong chụp. Nhập lý do xác nhận thay để đóng ca chụp và mở bước bàn giao ảnh.</p>`
          : `<p style="font-size:13px;color:#475569;margin:0;text-align:left;line-height:1.5;">Xác nhận đã hoàn tất buổi chụp tại hiện trường để chuyển sang bước hậu kỳ &amp; bàn giao ảnh.</p>`,
        input: 'textarea',
        inputLabel: needsOverride
          ? 'Lý do xác nhận thay thợ (bắt buộc)'
          : 'Ghi chú buổi chụp (tùy chọn)',
        inputPlaceholder: needsOverride
          ? 'VD: Thợ hết pin điện thoại, đã báo xong qua điện thoại...'
          : 'VD: Đã chụp xong các góc theo yêu cầu khách...',
        showCancelButton: true,
        confirmButtonColor: '#047857',
        cancelButtonColor: '#9CA3AF',
        confirmButtonText: 'Xác nhận đã chụp xong',
        cancelButtonText: 'Hủy',
        inputValidator: needsOverride
          ? (value) => {
              if (!value || !value.trim()) {
                return 'Vui lòng nhập lý do xác nhận thay thợ.';
              }
              return null;
            }
          : undefined,
      });

      if (!finishRes.isConfirmed) {
        setActionMenuId(null);
        return false;
      }

      const rawText = typeof finishRes.value === 'string' ? finishRes.value.trim() : '';
      try {
        for (const sch of targets) {
          await staffApi.finishScheduleShootAsProvider(
            _id,
            sch._id,
            needsOverride
              ? { overrideReason: rawText }
              : rawText
                ? { note: rawText }
                : {},
          );
        }
        await fetchOrders(true, true);
        toast.success('Đã xác nhận kết thúc buổi chụp. Bạn có thể bàn giao ảnh cho khách!');
      } catch (err: any) {
        toast.error(err?.message || 'Không thể kết thúc buổi chụp.');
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
