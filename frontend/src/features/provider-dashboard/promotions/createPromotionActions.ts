import React from 'react';
import type { useToast } from '../../../components/feedback/Toast';
import { ConfirmModal } from '../../../utils/confirmModal';
import { promotionsApi } from '../api/providerDashboardApi';
import type { useProviderInventoryState } from '../inventory/useProviderInventoryState';
import { toLocalDateKey } from '../shared/dateHelpers';
import type { useProviderPromotionsState } from './useProviderPromotionsState';

type Dependencies = Pick<ReturnType<typeof useProviderPromotionsState>,
  'vCode' | 'vName' | 'vDesc' | 'vType' | 'vValue' | 'vMaxDiscount' | 'vMinOrder' | 'vUsageLimit' | 'vUsageLimitPerUser' | 'vAudience' | 'vStartDate' | 'vEndDate' | 'editingVoucherId' | 'setEditingVoucherId' | 'setVCode' | 'setVName' | 'setVDesc' | 'setVType' | 'setVValue' | 'setVMaxDiscount' | 'setVMinOrder' | 'setVUsageLimit' | 'setVUsageLimitPerUser' | 'setVAudience' | 'setVStartDate' | 'setVEndDate' | 'setIsVoucherModalOpen' | 'cProductId' | 'cPackageId' | 'photoPackages' | 'cShootPeopleCount' | 'cAoDaiQuantity' | 'cName' | 'cDiscount' | 'cValidFrom' | 'cValidTo' | 'cMaxUsage' | 'cDesc' | 'cPrice' | 'editingComboId' | 'setEditingComboId' | 'setCName' | 'setCDesc' | 'setCProductId' | 'setCPackageId' | 'setCDiscount' | 'setCPrice' | 'setCMaxUsage' | 'setCAoDaiQuantity' | 'setCShootPeopleCount' | 'setCValidFrom' | 'setCValidTo'
> &
  Pick<ReturnType<typeof useProviderInventoryState>,
    'inventorySummary'
  > &
{
  vMinOrder?: any;
  toast: ReturnType<typeof useToast>;
  fetchProviderData: () => Promise<void>;
};

/** Recreated each render so handlers retain the dashboard's existing closure semantics. */
export function createPromotionActions({
  vCode, vName, vDesc, vType, vValue, vMaxDiscount, vMinOrder, vUsageLimit, vUsageLimitPerUser, vAudience, vStartDate, vEndDate,
  editingVoucherId, setEditingVoucherId, setVCode, setVName, setVDesc, setVType, setVValue,
  setVMaxDiscount, setVMinOrder, setVUsageLimit, setVUsageLimitPerUser, setVAudience, setVStartDate, setVEndDate, setIsVoucherModalOpen,
  toast, fetchProviderData, cProductId, cPackageId, photoPackages, cShootPeopleCount, inventorySummary,
  cAoDaiQuantity, cName, cDiscount, cValidFrom, cValidTo, cMaxUsage, cDesc, cPrice, editingComboId,
  setEditingComboId, setCName, setCDesc, setCProductId, setCPackageId, setCDiscount, setCPrice,
  setCMaxUsage, setCAoDaiQuantity, setCShootPeopleCount, setCValidFrom, setCValidTo,
}: Dependencies) {
  const clearVoucherForm = () => {
    setEditingVoucherId(null);
    setVCode('');
    setVName('');
    setVDesc('');
    setVType('PERCENTAGE');
    setVValue(10);
    setVMaxDiscount('');
    setVMinOrder(0);
    setVUsageLimit(50);
    setVUsageLimitPerUser(1);
    setVAudience('ALL');
    setVStartDate('');
    setVEndDate('');
  };

  const handleCreateOrUpdateVoucher = async (e: React.FormEvent): Promise<boolean> => {
    e.preventDefault();
    if (!vCode.trim()) {
      toast.error('Vui lòng nhập mã voucher');
      return false;
    }
    if (!vName.trim()) {
      toast.error('Vui lòng nhập tên chương trình voucher');
      return false;
    }
    if (vValue === '' || Number(vValue) <= 0) {
      toast.error('Giá trị giảm giá phải lớn hơn 0');
      return false;
    }
    if (vType === 'PERCENTAGE' && (Number(vValue) < 1 || Number(vValue) > 70)) {
      toast.error('Mức giảm theo phần trăm của cửa hàng phải từ 1% đến tối đa 70%');
      return false;
    }

    const payload: any = {
      code: vCode.toUpperCase().trim(),
      name: vName.trim(),
      description: vDesc?.trim() || null,
      discountType: vType === 'FIXED_AMOUNT' ? 'FIXED_AMOUNT' : 'PERCENTAGE',
      discountValue: Number(vValue),
      minOrderValue: vMinOrder !== '' && vMinOrder !== undefined ? Number(vMinOrder) : 0,
      maxDiscountAmount: vType === 'PERCENTAGE' && vMaxDiscount !== '' && Number(vMaxDiscount) > 0 ? Number(vMaxDiscount) : null,
      usageLimit: vUsageLimit !== '' && Number(vUsageLimit) > 0 ? Number(vUsageLimit) : null,
      usageLimitPerUser: vUsageLimitPerUser !== '' && Number(vUsageLimitPerUser) > 0 ? Number(vUsageLimitPerUser) : null,
      audience: vAudience || 'ALL',
      startDate: vStartDate ? new Date(vStartDate).toISOString() : new Date().toISOString(),
      endDate: vEndDate ? new Date(vEndDate).toISOString() : new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
    };

    try {
      if (editingVoucherId) {
        await promotionsApi.updateVoucher(editingVoucherId, payload);
        toast.success(`Cập nhật voucher "${vCode}" thành công!`);
      } else {
        await promotionsApi.createVoucher(payload);
        toast.success(`Tạo mã ưu đãi "${vCode}" thành công!`);
      }
      clearVoucherForm();
      setIsVoucherModalOpen(false);
      fetchProviderData();
      return true;
    } catch (err: any) {
      toast.error(err.message || 'Thao tác voucher thất bại');
      return false;
    }
  };

  const handleEditVoucher = (voucher: any) => {
    const id = voucher._id || voucher.id;
    setEditingVoucherId(id);
    setVCode(voucher.code || '');
    setVName(voucher.name || '');
    setVDesc(voucher.description || '');
    setVType(voucher.discountType === 'FIXED_AMOUNT' ? 'FIXED_AMOUNT' : 'PERCENTAGE');
    setVValue(voucher.discountValue ?? 10);
    setVMaxDiscount(voucher.maxDiscountAmount ?? '');
    setVMinOrder(voucher.minOrderValue ?? 0);
    setVUsageLimit(voucher.usageLimit ?? '');
    setVUsageLimitPerUser(voucher.usageLimitPerUser ?? '');
    setVAudience(voucher.audience === 'NEW_CUSTOMER' ? 'NEW_CUSTOMER' : 'ALL');
    setVStartDate(voucher.startDate ? toLocalDateKey(new Date(voucher.startDate)) : '');
    setVEndDate(voucher.endDate ? toLocalDateKey(new Date(voucher.endDate)) : '');
    setIsVoucherModalOpen(true);
  };

  const handleAddVoucher = handleCreateOrUpdateVoucher;

  const handleToggleVoucherStatus = async (voucher: any) => {
    const id = voucher._id || voucher.id;
    const nextStatus = voucher.status === 'INACTIVE' ? 'ACTIVE' : 'INACTIVE';
    try {
      await promotionsApi.updateVoucher(id, { status: nextStatus });
      toast.success(
        nextStatus === 'ACTIVE'
          ? `Đã kích hoạt lại mã "${voucher.code}".`
          : `Đã tạm dừng mã "${voucher.code}".`,
      );
      fetchProviderData();
    } catch (err: any) {
      toast.error(err.message || 'Không thể cập nhật trạng thái voucher');
    }
  };

  const handleDeleteVoucher = async (id: string, usedCount?: number) => {
    const hasUsage = Number(usedCount || 0) > 0;
    const result = await ConfirmModal.delete(
      hasUsage ? 'Ngừng hoạt động mã Voucher?' : 'Xóa mã Voucher?',
      hasUsage
        ? `Mã này đã có ${usedCount} lượt sử dụng nên hệ thống sẽ chuyển sang trạng thái Ngừng hoạt động để giữ lịch sử đối soát.`
        : 'Bạn có chắc chắn muốn xóa mã ưu đãi này? Khách hàng sẽ không còn áp dụng được mã sau khi xóa.',
      {
        confirmButtonText: hasUsage ? 'Lưu trữ & Tạm dừng' : 'Xóa voucher',
        cancelButtonText: 'Hủy',
      }
    );
    if (!result.isConfirmed) return;
    try {
      const res: any = await promotionsApi.deleteVoucher(id);
      if (res?.action === 'archived') {
        toast.success('Đã chuyển mã ưu đãi sang trạng thái Ngừng hoạt động.');
      } else {
        toast.success('Đã xóa mã ưu đãi thành công!');
      }
      fetchProviderData();
    } catch (err: any) {
      toast.error(err.message || 'Xóa voucher thất bại');
    }
  };

  const handleCreateOrUpdateCombo = async (e: React.FormEvent): Promise<boolean> => {
    e.preventDefault();
    if (!cProductId || !cPackageId) {
      toast.error('Vui lòng chọn cả áo dài và gói chụp ảnh');
      return false;
    }

    const selectedPkg = photoPackages.find(p => p._id === cPackageId);
    if (selectedPkg) {
      const maxPeopleAllowed = selectedPkg.maxPeople || 1;
      if (Number(cShootPeopleCount || 1) > maxPeopleAllowed) {
        toast.error(`Số người chụp trong combo (${cShootPeopleCount}) không được lớn hơn số người chụp tối đa của gói chụp ảnh (${maxPeopleAllowed} người)`);
        return false;
      }
    }

    const selectedAoDaiStock = cProductId && inventorySummary
      ? inventorySummary
        .filter((item: any) => item.productId === cProductId)
        .reduce((sum: number, item: any) => sum + (item.available || 0), 0)
      : 0;
    if (selectedAoDaiStock > 0 && Number(cAoDaiQuantity || 1) > selectedAoDaiStock) {
      toast.error(`Số lượng áo dài trong combo (${cAoDaiQuantity}) không được vượt quá số lượng tồn kho khả dụng (${selectedAoDaiStock})`);
      return false;
    }
    if (!cName.trim()) {
      toast.error('Vui lòng nhập tên combo');
      return false;
    }
    if (cDiscount === '' || cDiscount < 1 || cDiscount > 80) {
      toast.error('Phần trăm giảm giá phải nằm trong khoảng 1 - 80%');
      return false;
    }
    if (!cValidFrom || !cValidTo) {
      toast.error('Vui lòng chọn khoảng thời gian hiệu lực của combo');
      return false;
    }
    if (cValidFrom > cValidTo) {
      toast.error('Ngày bắt đầu không được lớn hơn ngày kết thúc');
      return false;
    }
    if (cMaxUsage === '' || Number(cMaxUsage) < 1) {
      toast.error('Số lượng giới hạn combo phải lớn hơn hoặc bằng 1');
      return false;
    }

    const payload: any = {
      name: cName,
      description: cDesc,
      discountPercent: Number(cDiscount),
      comboPrice: cPrice ? Number(cPrice) : undefined,
      validFrom: new Date(cValidFrom).toISOString(),
      validTo: new Date(cValidTo).toISOString(),
      maxUsage: Number(cMaxUsage),
      aoDaiQuantity: Number(cAoDaiQuantity || 1),
      shootPeopleCount: Number(cShootPeopleCount || 1),
    };

    if (!editingComboId) {
      payload.productId = cProductId;
      payload.photographyPackageId = cPackageId;
    }

    try {
      if (editingComboId) {
        await promotionsApi.updateCombo(editingComboId, payload);
        toast.success(`Cập nhật combo "${cName}" thành công!`);
      } else {
        await promotionsApi.createCombo(payload);
        toast.success(`Tạo combo "${cName}" thành công!`);
      }
      clearComboForm();
      fetchProviderData();
      return true;
    } catch (err: any) {
      toast.error(err.message || 'Thao tác combo thất bại');
      return false;
    }
  };

  const handleEditCombo = (combo: any) => {
    setEditingComboId(combo._id);
    setCName(combo.name);
    setCDesc(combo.description || '');
    setCProductId(combo.productId?._id || combo.productId || '');
    setCPackageId(combo.photographyPackageId?._id || combo.photographyPackageId || '');
    setCDiscount(combo.discountPercent);
    setCPrice(combo.comboPrice ? String(combo.comboPrice) : '');
    setCMaxUsage(combo.maxUsage || 10);
    setCAoDaiQuantity(combo.aoDaiQuantity || 1);
    setCShootPeopleCount(combo.shootPeopleCount || 1);

    if (combo.validFrom) {
      setCValidFrom(toLocalDateKey(new Date(combo.validFrom)));
    }
    if (combo.validTo) {
      setCValidTo(toLocalDateKey(new Date(combo.validTo)));
    }
  };

  const handleDeleteCombo = async (id: string) => {
    const result = await ConfirmModal.delete(
      'Xóa combo khuyến mãi?',
      'Bạn có chắc chắn muốn xóa gói combo ưu đãi này khỏi danh sách khuyến mãi?',
      {
        confirmButtonText: 'Xóa combo',
        cancelButtonText: 'Hủy',
      }
    );
    if (!result.isConfirmed) return;
    try {
      await promotionsApi.deleteCombo(id);
      toast.success('Xóa combo thành công!');
      fetchProviderData();
    } catch (err: any) {
      toast.error(err.message || 'Xóa combo thất bại');
    }
  };

  const clearComboForm = () => {
    setEditingComboId(null);
    setCName('');
    setCDesc('');
    setCProductId('');
    setCPackageId('');
    setCDiscount(10);
    setCPrice('');
    setCValidFrom('');
    setCValidTo('');
    setCMaxUsage(10);
    setCAoDaiQuantity(1);
    setCShootPeopleCount(1);
  };

  return {
    handleAddVoucher, handleCreateOrUpdateVoucher, handleEditVoucher, clearVoucherForm,
    handleToggleVoucherStatus, handleDeleteVoucher, handleCreateOrUpdateCombo, clearComboForm,
    handleEditCombo, handleDeleteCombo,
  };
}
