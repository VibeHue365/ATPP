import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  getNotificationTargetRole,
  resolveNotificationDestination,
} from '../../utils/notificationRouting';
import { BookingDetailModal } from '../../components/common/BookingDetailModal';
import { useToast } from '../../components/feedback/Toast';
import { useSocket } from '../../context/SocketContext';
import { useAuth } from '../../features/auth/hooks/useAuth';
import { PortfolioItemFormModal } from '../../features/photographers/components/PortfolioItemFormModal';

import { ProviderOverviewPanel, type OverviewNavigateOptions } from '../../features/provider-dashboard/overview/ProviderOverviewPanel';
import { createAnalyticsActions } from '../../features/provider-dashboard/analytics/createAnalyticsActions';
import { useProviderAnalyticsState } from '../../features/provider-dashboard/analytics/useProviderAnalyticsState';

import { createCalendarActions } from '../../features/provider-dashboard/calendar/createCalendarActions';
import { useProviderCalendarState } from '../../features/provider-dashboard/calendar/useProviderCalendarState';
import { CampaignModal } from '../../features/provider-dashboard/collections/CampaignModal';

import { createCampaignActions } from '../../features/provider-dashboard/collections/createCampaignActions';
import { createProductDataActions } from '../../features/provider-dashboard/collections/createProductDataActions';
import { createProductWizardActions } from '../../features/provider-dashboard/collections/createProductWizardActions';
import { ProductWizardModal } from '../../features/provider-dashboard/collections/ProductWizardModal';
import { useProductWizardState } from '../../features/provider-dashboard/collections/useProductWizardState';
import { useProviderCampaignState } from '../../features/provider-dashboard/collections/useProviderCampaignState';
import { useProviderProductsState } from '../../features/provider-dashboard/collections/useProviderProductsState';
import { productsApi } from '../../features/provider-dashboard/api/providerDashboardApi';
import { createProviderDataActions } from '../../features/provider-dashboard/hooks/createProviderDataActions';
import { createSessionActions } from '../../features/provider-dashboard/hooks/createSessionActions';
import { useProviderNavigationState } from '../../features/provider-dashboard/hooks/useProviderNavigationState';
import { useProviderNotifications } from '../../features/provider-dashboard/hooks/useProviderNotifications';
import { useProviderSessionState } from '../../features/provider-dashboard/hooks/useProviderSessionState';
import { AddInventoryModal } from '../../features/provider-dashboard/inventory/AddInventoryModal';
import { createInventoryActions } from '../../features/provider-dashboard/inventory/createInventoryActions';
import { EditInventoryModal } from '../../features/provider-dashboard/inventory/EditInventoryModal';

import { useProviderInventoryState } from '../../features/provider-dashboard/inventory/useProviderInventoryState';
import { VariantQuantityModal } from '../../features/provider-dashboard/inventory/VariantQuantityModal';
import { ProviderHeader } from '../../features/provider-dashboard/layout/ProviderHeader';
import { ProviderSidebar } from '../../features/provider-dashboard/layout/ProviderSidebar';
import { createBookingActions } from '../../features/provider-dashboard/orders/createBookingActions';
import { createIncidentActions } from '../../features/provider-dashboard/orders/createIncidentActions';
import { createOrderDataActions } from '../../features/provider-dashboard/orders/createOrderDataActions';
import { IncidentReportModal } from '../../features/provider-dashboard/orders/IncidentReportModal';
import { getOrderGroup } from '../../features/provider-dashboard/orders/orderHelpers';
import { getRentalOrderTabId, orderHasRentalItems, orderMatchesRentalFilter, parseRentalOrderTab } from '../../features/provider-dashboard/orders/rentalOrderFilters';
import { getBookingStatusGroup, normalizeBookingStatusCode } from '../../utils/bookingStatus';

import { useProviderIncidentState } from '../../features/provider-dashboard/orders/useProviderIncidentState';
import { useProviderOrderState } from '../../features/provider-dashboard/orders/useProviderOrderState';
import { createPayoutActions } from '../../features/provider-dashboard/payouts/createPayoutActions';

import { useProviderPayoutsState } from '../../features/provider-dashboard/payouts/useProviderPayoutsState';
import { createPortfolioActions } from '../../features/provider-dashboard/portfolio/createPortfolioActions';

import { PortfolioPreviewModal } from '../../features/provider-dashboard/portfolio/PortfolioPreviewModal';
import { useProviderPortfolioState } from '../../features/provider-dashboard/portfolio/useProviderPortfolioState';

import { createPromotionActions } from '../../features/provider-dashboard/promotions/createPromotionActions';
import { useProviderPromotionsState } from '../../features/provider-dashboard/promotions/useProviderPromotionsState';

import { createReviewActions } from '../../features/provider-dashboard/reviews/createReviewActions';
import { ReviewReplyModal } from '../../features/provider-dashboard/reviews/ReviewReplyModal';

import { useProviderReviewsState } from '../../features/provider-dashboard/reviews/useProviderReviewsState';

import { createProfileActions } from '../../features/provider-dashboard/service-profile/createProfileActions';
import { buildCancellationPolicySummary, normalizeCancellationRefundRules } from '../../features/provider-dashboard/service-profile/policyHelpers';

import { useProviderProfileState } from '../../features/provider-dashboard/service-profile/useProviderProfileState';
import { createTrustActions } from '../../features/provider-dashboard/trust/createTrustActions';

// Sub-tab Panels lazy-loaded for optimal bundle splitting
const CalendarPanel = React.lazy(() => import('../../features/provider-dashboard/calendar/CalendarPanel').then(m => ({ default: m.CalendarPanel })));
const CollectionsPanel = React.lazy(() => import('../../features/provider-dashboard/collections/CollectionsPanel').then(m => ({ default: m.CollectionsPanel })));
const InventoryPanel = React.lazy(() => import('../../features/provider-dashboard/inventory/InventoryPanel').then(m => ({ default: m.InventoryPanel })));
const OrdersPanel = React.lazy(() => import('../../features/provider-dashboard/orders/OrdersPanel').then(m => ({ default: m.OrdersPanel })));
const ProviderContractsPanel = React.lazy(() => import('../../features/provider-dashboard/contracts/ProviderContractsPanel').then(m => ({ default: m.ProviderContractsPanel })));
const PayoutsPanel = React.lazy(() => import('../../features/provider-dashboard/payouts/PayoutsPanel').then(m => ({ default: m.PayoutsPanel })));
const PortfolioPanel = React.lazy(() => import('../../features/provider-dashboard/portfolio/PortfolioPanel').then(m => ({ default: m.PortfolioPanel })));
const CombosPanel = React.lazy(() => import('../../features/provider-dashboard/combos/CombosPanel').then(m => ({ default: m.CombosPanel })));
const ReviewsPanel = React.lazy(() => import('../../features/provider-dashboard/reviews/ReviewsPanel').then(m => ({ default: m.ReviewsPanel })));
const RolesPanel = React.lazy(() => import('../../features/provider-dashboard/roles/RolesPanel').then(m => ({ default: m.RolesPanel })));
const ServiceProfilePanel = React.lazy(() => import('../../features/provider-dashboard/service-profile/ServiceProfilePanel').then(m => ({ default: m.ServiceProfilePanel })));
const TrustPanel = React.lazy(() => import('../../features/provider-dashboard/trust/TrustPanel').then(m => ({ default: m.TrustPanel })));

const PhotographyPackageManager = React.lazy(() => import('../../features/photography-packages/components/PhotographyPackageManager').then(m => ({ default: m.PhotographyPackageManager })));
const StaffManagementPanel = React.lazy(() => import('../../features/provider-dashboard/staff/StaffManagementPanel').then(m => ({ default: m.StaffManagementPanel })));

const DashboardTabLoader: React.FC = () => (
  <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '320px' }}>
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
      <div style={{ width: '36px', height: '36px', border: '3px solid rgba(192, 130, 97, 0.2)', borderTopColor: 'var(--color-primary, #C08261)', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
      <span style={{ fontSize: '14px', color: 'var(--color-text-muted, #888)' }}>Đang tải dữ liệu...</span>
    </div>
  </div>
);

import { CustomerRatingModal } from '../../features/provider-dashboard/trust/CustomerRatingModal';

import { useProviderTrustState } from '../../features/provider-dashboard/trust/useProviderTrustState';
import { NotificationsPage } from '../notifications/NotificationsPage';
import { ChatPage } from '../chat/ChatPage';
import { chatService } from '../../services/chatService';
import './providerServiceProfile.css';

export const ProviderDashboard: React.FC = () => {
  // Feature state is always mounted here, independent of the visible panel.
  // Cross-feature callbacks are deferred until invocation to preserve the original closures.

  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [pendingOrderBookingId, setPendingOrderBookingId] = useState<string | null>(() => {
    const raw = searchParams.get('bookingId');
    return raw ? raw.trim() : null;
  });
  const handledBookingQueryRef = useRef<string | null>(
    searchParams.get('bookingId')?.trim() || null,
  );
  const handledProductQueryRef = useRef<string | null>(null);
  const lastAppliedSearchRef = useRef<string | null>(null);
  const openEditModalRef = useRef<(product: any) => void>(() => {});

  const clearProviderBookingParam = useCallback(() => {
    setPendingOrderBookingId(null);
    if (!searchParams.has('bookingId')) return;
    const next = new URLSearchParams(searchParams);
    next.delete('bookingId');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const { logout, user, isAuthenticated } = useAuth();

  const toast = useToast();

  useEffect(() => {
    if (isAuthenticated !== undefined) {
      if (!isAuthenticated) {
        navigate('/auth/login', { replace: true });
        return;
      }
      const roles = user?.roles || [];
      const isProvider = roles.some(r => r.toUpperCase() === 'PROVIDER');
      if (!isProvider) {
        toast.error('Bạn không có quyền truy cập trang quản trị của Đối tác!');
        navigate('/', { replace: true });
      }
    }
  }, [user, isAuthenticated, navigate, toast]);

  const { currentView, setCurrentView, collectionTab, setCollectionTab, isSidebarCollapsed, toggleSidebar } = useProviderNavigationState();

  const {
    provider, setProvider, selectedBookingId, setSelectedBookingId, isDetailModalOpen,
    setIsDetailModalOpen, isLoadingProvider, setIsLoadingProvider,
  } = useProviderSessionState();


  const {
    analyticsData, setAnalyticsData, chartTimeRange, setChartTimeRange,
  } = useProviderAnalyticsState();

  const {
    portfolioItems, setPortfolioItems, isPortfolioFormOpen, setIsPortfolioFormOpen, isPortfolioSaving,
    setIsPortfolioSaving, hoveredItemId, setHoveredItemId, editingPortfolioItem, setEditingPortfolioItem,
    previewPortfolioItem, setPreviewPortfolioItem, previewImageIndex, setPreviewImageIndex,
  } = useProviderPortfolioState();

  const hasPhotographyCapability = Array.isArray(provider?.capabilities) && provider.capabilities.includes('PHOTOGRAPHY');

  const hasAodaiCapability = Array.isArray(provider?.capabilities) && (provider.capabilities.includes('COSTUME_RENTAL') || provider.capabilities.includes('AODAI_RENTAL') || provider.capabilities.includes('RENTAL'));

  const {
    prodSearch, setProdSearch, prodSortBy, setProdSortBy, prodPage, setProdPage, prodLimit, prodTotal,
    setProdTotal, prodSummary, setProdSummary, prodSizeFilter, setProdSizeFilter, prodColorFilter, setProdColorFilter,
    debouncedProdSearch, setDebouncedProdSearch, products, setProducts, categories, setCategories,
    loadingProducts, setLoadingProducts, styleCategories, setStyleCategories, eventCategories,
    setEventCategories,
  } = useProviderProductsState();

  const {
    invSearch, setInvSearch, invSortBy, setInvSortBy, invStatusFilter, setInvStatusFilter,
    invConditionFilter, setInvConditionFilter, invPage, setInvPage, invSummaryPage, setInvSummaryPage,
    invLimit, invTotal, setInvTotal, debouncedInvSearch, setDebouncedInvSearch, inventoryItems,
    setInventoryItems, inventorySummary, setInventorySummary, myProductsList, setMyProductsList,
    isLoadingInventory, setIsLoadingInventory, variantEditRow, setVariantEditRow, variantEditQty,
    setVariantEditQty, variantBusy, setVariantBusy, isAddInventoryOpen, setIsAddInventoryOpen,
    addInvProductId, setAddInvProductId, addInvSize, setAddInvSize, addInvColor, setAddInvColor,
    addInvMaterial, setAddInvMaterial, addInvQuantity, setAddInvQuantity, addInvCondition,
    setAddInvCondition, addInvNotes, setAddInvNotes, isEditInventoryOpen, setIsEditInventoryOpen,
    editInvItem, setEditInvItem, editInvStatus, setEditInvStatus, editInvCondition, setEditInvCondition,
    editInvNotes, setEditInvNotes,
  } = useProviderInventoryState();

  const {
    isCampaignModalOpen, setIsCampaignModalOpen, campaignOccasion, setCampaignOccasion, campaignType, setCampaignType,
    campaignPercent, setCampaignPercent, campaignStart, setCampaignStart, campaignEnd, setCampaignEnd, activeCampaign,
    setActiveCampaign, submittingCampaign, setSubmittingCampaign,
  } = useProviderCampaignState();

  useEffect(() => {
    if (provider) {
      if (!hasAodaiCapability && currentView === 'collections') {
        setCurrentView('overview');
      }
      if (!hasPhotographyCapability && (currentView === 'portfolio' || currentView === 'photography-packages')) {
        setCurrentView('overview');
      }
    }
  }, [provider, hasAodaiCapability, hasPhotographyCapability, currentView, setCurrentView]);

  const {
    schedules, setSchedules, selectedScheduleDays, setSelectedScheduleDays, workingHourRanges,
    setWorkingHourRanges, editingScheduleDay, setEditingScheduleDay, blockedDate, setBlockedDate,
    scheduleCapability, setScheduleCapability,
    activeSubNavTab, setActiveSubNavTab, calendarMonth, setCalendarMonth,
    selectedDate, setSelectedDate, blockType, setBlockType, blockSlotStart,
    setBlockSlotStart, blockSlotEnd, setBlockSlotEnd, blockReason, setBlockReason,
    listTab, setListTab, replaceUnselectedDays, setReplaceUnselectedDays, hourlySlotDurationMinutes, setHourlySlotDurationMinutes,
  } = useProviderCalendarState();

  const {
    vouchers, setVouchers, combos, setCombos, photoPackages, setPhotoPackages, cName, setCName, cDesc,
    setCDesc, cProductId, setCProductId, cPackageId, setCPackageId, cDiscount, setCDiscount, cPrice,
    setCPrice, cValidFrom, setCValidFrom, cValidTo, setCValidTo, cMaxUsage, setCMaxUsage, cAoDaiQuantity,
    setCAoDaiQuantity, cShootPeopleCount, setCShootPeopleCount, isAoDaiModalOpen, setIsAoDaiModalOpen,
    isPackageModalOpen, setIsPackageModalOpen, aoDaiSearch, setAoDaiSearch, packageSearch,
    setPackageSearch, editingComboId, setEditingComboId, editingVoucherId, setEditingVoucherId,
    vCode, setVCode, vName, setVName, vDesc, setVDesc, vType, setVType, vValue, setVValue,
    vMaxDiscount, setVMaxDiscount, vMinOrder, setVMinOrder, vUsageLimit, setVUsageLimit,
    vUsageLimitPerUser, setVUsageLimitPerUser, vAudience, setVAudience,
    vStartDate, setVStartDate, vEndDate, setVEndDate, isVoucherModalOpen, setIsVoucherModalOpen,
  } = useProviderPromotionsState();

  useEffect(() => {
    if (cProductId && cPackageId) {
      const prod = myProductsList.find(p => p._id === cProductId);
      const pkg = photoPackages.find(p => p._id === cPackageId);
      if (prod && pkg) {
        const discountPercent = Number(cDiscount) || 0;
        const originalPrice = (prod.basePrice || 0) + (pkg.price || 0);
        const calculatedPrice = Math.round(originalPrice * (1 - discountPercent / 100));
        setCPrice(String(calculatedPrice));
      }
    }
  }, [cProductId, cPackageId, cDiscount, myProductsList, photoPackages, setCPrice]);

  const {
    reviewsData, setReviewsData, replyingReviewId, setReplyingReviewId, replyText, setReplyText,
  } = useProviderReviewsState();

  const {
    bookingsState, setBookingsState, ratingBooking, setRatingBooking, cRating, setCRating, cComment,
    setCComment, searchCustId, setSearchCustId, trustScoreResult, setTrustScoreResult,
  } = useProviderTrustState();

  const {
    payouts,
    setPayouts,
    isLoadingPayouts,
    setIsLoadingPayouts,
    payoutsError,
    setPayoutsError,
    payoutSummary,
    setPayoutSummary,
    payoutLifetimeSummary,
    setPayoutLifetimeSummary,
    payoutPagination,
    setPayoutPagination,
    payoutFilters,
    setPayoutFilters,
  } = useProviderPayoutsState();

  const {
    businessName, setBusinessName, phone, setPhone, addressLine, setAddressLine, city, setCity,
    cancellationRefundRules, setCancellationRefundRules, cancellationAdditionalNotes,
    setCancellationAdditionalNotes, comboDiscountPercent, setComboDiscountPercent, baseLatitude,
    setBaseLatitude, baseLongitude, setBaseLongitude, serviceRadiusKm, setServiceRadiusKm,
    useBusinessAddressForPickup, setUseBusinessAddressForPickup, turnaroundSlots, setTurnaroundSlots, pickupAddressLine, setPickupAddressLine,
    pickupLatitude, setPickupLatitude, pickupLongitude, setPickupLongitude, profileSection,
    setProfileSection, isSavingProfile, setIsSavingProfile, coverUrl, setCoverUrl,
  } = useProviderProfileState();

  const {
    isNotiOpen, setIsNotiOpen, notifications, loadingNoti, notiRef, fetchNotifications,
    providerUnreadCount, handleNotiMarkAsRead, handleNotiMarkAllAsRead, getNotiTimeAgo, getNotiTypeStyle,
  } = useProviderNotifications();

  const normalizedCancellationRules = normalizeCancellationRefundRules(cancellationRefundRules);

  const cancellationPolicySummary = buildCancellationPolicySummary(normalizedCancellationRules, cancellationAdditionalNotes);

  const persistedCancellationConfig = provider?.policies?.cancellationPolicyConfig;

  const persistedCancellationRules = Array.isArray(persistedCancellationConfig?.refundRules)
    ? normalizeCancellationRefundRules(persistedCancellationConfig.refundRules)
    : [];

  const persistedCancellationNotes = persistedCancellationConfig
    ? (persistedCancellationConfig.additionalNotes || '')
    : (provider?.policies?.cancellationPolicy ?? '');

  const profileHasUnsavedChanges = Boolean(provider) && (
    businessName !== (provider?.businessName ?? '') ||
    coverUrl !== (provider?.media?.coverUrl ?? '') ||
    phone !== (provider?.contact?.phone ?? '') ||
    addressLine !== (provider?.address?.addressLine ?? '') ||
    city !== (provider?.address?.city ?? '') ||
    cancellationPolicySummary !== (provider?.policies?.cancellationPolicy ?? '') ||
    JSON.stringify(normalizedCancellationRules) !== JSON.stringify(persistedCancellationRules) ||
    cancellationAdditionalNotes !== persistedCancellationNotes ||
    baseLatitude !== (provider?.address?.geo?.coordinates?.[1]?.toString() ?? '') ||
    baseLongitude !== (provider?.address?.geo?.coordinates?.[0]?.toString() ?? '') ||
    serviceRadiusKm !== (provider?.photographySettings?.serviceRadiusKm?.toString() ?? '') ||
    useBusinessAddressForPickup !== (provider?.rentalSettings?.useBusinessAddressForPickup !== false) ||
    pickupAddressLine !== (provider?.rentalSettings?.pickupLocation?.addressLine ?? '') ||
    pickupLatitude !== (provider?.rentalSettings?.pickupLocation?.geo?.coordinates?.[1]?.toString() ?? '') ||
    pickupLongitude !== (provider?.rentalSettings?.pickupLocation?.geo?.coordinates?.[0]?.toString() ?? '')
  );

  const {
    orders, setOrders, loadingOrders, setLoadingOrders, orderTab, setOrderTab, bookingTypeFilter,
    setBookingTypeFilter, orderMonthFilter, setOrderMonthFilter, activePage, setActivePage,
    actionMenuId, setActionMenuId,
  } = useProviderOrderState();

  const {
    reportingOrder, setReportingOrder, selectedItemId, setSelectedItemId, incidentDesc, setIncidentDesc,
    incidentPhotos, setIncidentPhotos, incidentAmount, setIncidentAmount, incidentActionType,
    setIncidentActionType,
  } = useProviderIncidentState();

  const {
    isModalOpen, setIsModalOpen, editingProduct, setEditingProduct, prodName, setProdName, prodCategoryId,
    setProdCategoryId, prodDescription, setProdDescription, prodBasePrice, setProdBasePrice,
    prodDepositAmount, setProdDepositAmount, prodReplacementValue, setProdReplacementValue, prodSizes, setProdSizes, prodColors, setProdColors,
    prodMaterials, setProdMaterials, prodStatus, setProdStatus, prodImages, setProdImages,
    prodColorImages, setProdColorImages, uploadingColor, setUploadingColor, uploadingImages,
    setUploadingImages, prodVideos, setProdVideos, uploadingVideos, setUploadingVideos, prodStyle,
    setProdStyle, prodOccasions, setProdOccasions, prodStyleCategoryIds, setProdStyleCategoryIds,
    prodEventCategoryIds, setProdEventCategoryIds, variants, setVariants, wizardStep, setWizardStep,
    prodCustomTags, setProdCustomTags, customTagInput, setCustomTagInput,
    createdDraftId, setCreatedDraftId, activeTagCodes, setActiveTagCodes, editInvSummary,
    setEditInvSummary, savingDraft, setSavingDraft,
  } = useProductWizardState();

  const { handlePeriodChange } = createAnalyticsActions({
    setChartTimeRange,
    setAnalyticsData
  });

  const { fetchProviderData } = createProviderDataActions({
    setIsLoadingProvider,
    setProvider,
    setBusinessName,
    setPhone,
    setAddressLine,
    setCity,
    setCoverUrl,
    setCancellationRefundRules,
    setCancellationAdditionalNotes,
    setComboDiscountPercent,
    setBaseLatitude,
    setBaseLongitude,
    setServiceRadiusKm,
    setUseBusinessAddressForPickup,
    setTurnaroundSlots,
    setPickupAddressLine,
    setPickupLatitude,
    setPickupLongitude,
    currentView,
    setPortfolioItems,
    setPhotoPackages,
    setMyProductsList,
    setInventorySummary,
    setCombos,
    setVouchers,
    setSchedules,
    setReviewsData,
    setBookingsState,
    setAnalyticsData,
    toast,
    navigate,
    logout
  });

  const { fetchPayouts } = createPayoutActions({
    setPayouts,
    setIsLoadingPayouts,
    setPayoutsError,
    setPayoutSummary,
    setPayoutLifetimeSummary,
    setPayoutPagination,
    payoutFilters,
    setPayoutFilters,
  });

  const { handleUpdateProfile } = createProfileActions({
    businessName,
    phone,
    addressLine,
    city,
    toast,
    cancellationRefundRules,
    cancellationAdditionalNotes,
    setIsSavingProfile,
    provider,
    coverUrl,
    baseLatitude,
    baseLongitude,
    useBusinessAddressForPickup,
    turnaroundSlots,
    pickupAddressLine,
    pickupLatitude,
    pickupLongitude,
    serviceRadiusKm,
    comboDiscountPercent,
    fetchProviderData: (...args) => fetchProviderData(...args)
  });

  const { toggleScheduleDay, updateWorkingHourRange, handleSaveRecurringSchedules, handleCloseRecurringDay, handleOpenRecurringDay, handleBlockDate, handleEditRecurringSchedule, handleUnblockDate } = createCalendarActions({
    setSelectedScheduleDays,
    setWorkingHourRanges,
    selectedScheduleDays,
    toast,
    workingHourRanges,
    scheduleCapability,
    hasPhotographyCapability,
    hasAodaiCapability,
    setEditingScheduleDay,
    editingScheduleDay,
    replaceUnselectedDays,
    hourlySlotDurationMinutes,
    fetchProviderData: (...args) => fetchProviderData(...args),
    blockedDate,
    setBlockedDate,
    blockType,
    blockSlotStart,
    blockSlotEnd,
    blockReason,
    setBlockReason,
  });

  const { handleAddPortfolio, handleRemovePortfolio, handleDeletePortfolioItem, handlePortfolioFormSubmit } = createPortfolioActions({
    toast,
    fetchProviderData: (...args) => fetchProviderData(...args),
    setIsPortfolioSaving,
    editingPortfolioItem,
    setIsPortfolioFormOpen,
    setEditingPortfolioItem
  });

  const { handleReportReview, handleReplyReview } = createReviewActions({
    replyingReviewId,
    replyText,
    toast,
    setReplyingReviewId,
    setReplyText,
    fetchProviderData: (...args) => fetchProviderData(...args)
  });

  const { handleSearchTrustScore, handleRateCustomer, viewCustomerTrust } = createTrustActions({
    setIsDetailModalOpen,
    setCurrentView,
    setSearchCustId,
    setTrustScoreResult,
    ratingBooking,
    cRating,
    cComment,
    toast,
    setRatingBooking,
    setCComment,
    setCRating,
    fetchProviderData: (...args) => fetchProviderData(...args),
    searchCustId
  });

  const { handleLogoutClick } = createSessionActions({
    logout,
    toast,
    navigate
  });

  void handleAddPortfolio;

  void handleRemovePortfolio;

  const {
    fetchInventoryData, handleRemoveVariant, handleDeleteInventoryItem, handleCreateInventoryItem,
    handleUpdateInventoryItem, handleQuickUpdateStatus, handleAdjustVariantQuantity, handleBulkMarkAvailable,
  } = createInventoryActions({
    setIsLoadingInventory,
    invPage,
    debouncedInvSearch,
    invStatusFilter,
    invConditionFilter,
    invSortBy,
    invLimit,
    setInventoryItems,
    setInvTotal,
    setInventorySummary,
    setMyProductsList,
    toast,
    addInvProductId,
    addInvMaterial,
    addInvSize,
    addInvColor,
    addInvQuantity,
    addInvCondition,
    addInvNotes,
    myProductsList,
    setIsAddInventoryOpen,
    setAddInvProductId,
    setAddInvSize,
    setAddInvColor,
    setAddInvMaterial,
    setAddInvQuantity,
    setAddInvCondition,
    setAddInvNotes,
    editingProduct,
    loadEditInvSummary: (...args) => loadEditInvSummary(...args),
    editInvItem,
    editInvStatus,
    editInvCondition,
    editInvNotes,
    setIsEditInventoryOpen,
    setEditInvItem,
    setInvSummaryPage,
    setInvPage,
    isModalOpen,
    variantEditRow,
    variantBusy,
    variantEditQty,
    setVariantBusy,
    setVariantEditRow
  });

  const {
    handleAddVoucher, handleCreateOrUpdateVoucher, handleEditVoucher, clearVoucherForm,
    handleToggleVoucherStatus, handleDeleteVoucher, handleCreateOrUpdateCombo, clearComboForm, handleEditCombo,
    handleDeleteCombo,
  } = createPromotionActions({
    vCode,
    vName,
    vDesc,
    vType,
    vValue,
    vMaxDiscount,
    vMinOrder,
    vUsageLimit,
    vUsageLimitPerUser,
    vAudience,
    vStartDate,
    vEndDate,
    editingVoucherId,
    setEditingVoucherId,
    setIsVoucherModalOpen,
    toast,
    setVCode,
    setVName,
    setVDesc,
    setVType,
    setVValue,
    setVMaxDiscount,
    setVMinOrder,
    setVUsageLimit,
    setVUsageLimitPerUser,
    setVAudience,
    setVStartDate,
    setVEndDate,
    fetchProviderData,
    cProductId,
    cPackageId,
    photoPackages,
    cShootPeopleCount,
    inventorySummary,
    cAoDaiQuantity,
    cName,
    cDiscount,
    cValidFrom,
    cValidTo,
    cMaxUsage,
    cDesc,
    cPrice,
    editingComboId,
    setEditingComboId,
    setCName,
    setCDesc,
    setCProductId,
    setCPackageId,
    setCDiscount,
    setCPrice,
    setCMaxUsage,
    setCAoDaiQuantity,
    setCShootPeopleCount,
    setCValidFrom,
    setCValidTo
  });

  const { handleSendIncidentReport, handleIncidentPhotoUpload } = createIncidentActions({
    toast,
    setIncidentPhotos,
    reportingOrder,
    selectedItemId,
    incidentPhotos,
    incidentAmount,
    incidentDesc,
    incidentActionType,
    setReportingOrder,
    setSelectedItemId,
    setIncidentDesc,
    setIncidentAmount,
    setIncidentActionType,
    fetchOrders: (...args) => fetchOrders(...args)
  });

  const { fetchOrders } = createOrderDataActions({
    setLoadingOrders,
    setOrders,
    actionMenuId,
    toast
  });

  const { resolveRescheduleRequest, changeOrderStatus } = createBookingActions({
    orders,
    setActionMenuId,
    setOrders,
    toast,
    fetchOrders: (...args) => fetchOrders(...args)
  });

  const { fetchCategories, fetchServiceCategories, fetchProducts, handleDeleteProduct } = createProductDataActions({
    setLoadingProducts,
    debouncedProdSearch,
    prodSortBy,
    prodPage,
    prodLimit,
    prodSizeFilter,
    prodColorFilter,
    products,
    setProducts,
    setProdTotal,
    setProdSummary,
    toast,
    setCategories,
    prodCategoryId,
    setProdCategoryId,
    setStyleCategories,
    setEventCategories,
    fetchInventoryData
  });

  const { fetchActiveCampaign, openCampaignModal, handleDeactivateCampaign, handleCreateCampaign } = createCampaignActions({
    setActiveCampaign,
    setCampaignOccasion,
    setCampaignType,
    setCampaignPercent,
    setCampaignStart,
    setCampaignEnd,
    setIsCampaignModalOpen,
    campaignOccasion,
    campaignType,
    toast,
    campaignPercent,
    campaignStart,
    campaignEnd,
    setSubmittingCampaign,
    fetchProducts: (...args) => fetchProducts(...args)
  });

  const {
    loadEditInvSummary, openAddModal, openEditModal, handleDuplicateProduct, handleWizardCancel,
    handleImageChange, removeImage, handleVideoChange, removeVideo, updateVariantRow, removeVariantRow,
    addVariantRow, colorsNeedingImages, handleColorImageChange, removeColorImage, handleWizardFinish,
    handleWizardBack, handleWizardNext, handleWizardGoTo, handlePrepareSizeChart,
  } = createProductWizardActions({
    setEditingProduct,
    setProdName,
    setProdDescription,
    setProdBasePrice,
    setProdDepositAmount,
    setProdReplacementValue,
    setProdSizes,
    setProdColors,
    setProdMaterials,
    setProdStatus,
    setProdImages,
    setProdColorImages,
    setProdVideos,
    setProdStyle,
    setProdOccasions,
    setProdStyleCategoryIds,
    setProdEventCategoryIds,
    prodCustomTags,
    setProdCustomTags,
    setCustomTagInput,
    setVariants,
    setWizardStep,
    setCreatedDraftId,
    setActiveTagCodes,
    categories,
    setProdCategoryId,
    setIsModalOpen,
    setEditInvSummary,
    setUploadingImages,
    toast,
    prodVideos,
    setUploadingVideos,
    editingProduct,
    editInvSummary,
    variants,
    setUploadingColor,
    prodImages,
    prodColorImages,
    prodName,
    prodCategoryId,
    prodDescription,
    prodBasePrice,
    prodDepositAmount,
    prodReplacementValue,
    prodStatus,
    prodStyle,
    prodOccasions,
    prodStyleCategoryIds,
    prodEventCategoryIds,
    wizardStep,
    setSavingDraft,
    createdDraftId,
    activeTagCodes,
    styleCategories,
    eventCategories,
    fetchProducts: (...args) => fetchProducts(...args)
  });

  const handleProviderNotificationClick = async (notification: any) => {
    if (!notification?.isRead && notification?._id) {
      await handleNotiMarkAsRead(notification._id);
    }
    setIsNotiOpen(false);

    if (getNotificationTargetRole(notification) === 'customer') {
      const customerDestination = resolveNotificationDestination(notification, {
        defaultRole: 'customer',
        fallbackBookingList: true,
      });
      if (customerDestination) {
        navigate(customerDestination);
      }
      return;
    }

    if (
      notification?.metadata?.action === 'REVIEW_RENTAL_PRICE' &&
      notification?.metadata?.productId
    ) {
      setCollectionTab('products');
      setCurrentView('collections');
      try {
        const product = await productsApi.getMyListing<any>(
          notification.metadata.productId,
        );
        openEditModal(product);
      } catch (error: any) {
        toast.error(
          error?.message || 'Không thể mở sản phẩm cần xem lại giá.',
        );
      }
      return;
    }

    const bookingId = notification?.metadata?.bookingId
      ? String(notification.metadata.bookingId).trim()
      : '';
    if (bookingId) {
      setPendingOrderBookingId(bookingId);
      setCurrentView('orders');
    }
  };

  openEditModalRef.current = openEditModal;

  // Sync deep-link query params only when the query string actually changes
  // so sidebar view switching is never overridden by stale ?view= params.
  const searchKey = searchParams.toString();
  useEffect(() => {
    if (lastAppliedSearchRef.current === searchKey) return;
    const isInitialSync = lastAppliedSearchRef.current === null;
    lastAppliedSearchRef.current = searchKey;

    const params = new URLSearchParams(searchKey);
    const viewParam = params.get('view');
    const bookingIdParam = params.get('bookingId')?.trim() || '';
    const productIdParam = params.get('productId')?.trim() || '';

    if (bookingIdParam) {
      setCurrentView('orders');
      if (isInitialSync || handledBookingQueryRef.current !== bookingIdParam) {
        handledBookingQueryRef.current = bookingIdParam;
        setPendingOrderBookingId(bookingIdParam);
      }
      return;
    }

    handledBookingQueryRef.current = null;

    if (viewParam === 'orders') {
      setCurrentView('orders');
      return;
    }

    if (
      viewParam === 'collections' &&
      productIdParam &&
      handledProductQueryRef.current !== productIdParam
    ) {
      handledProductQueryRef.current = productIdParam;
      setCollectionTab('products');
      setCurrentView('collections');
      void productsApi
        .getMyListing<any>(productIdParam)
        .then((product) => {
          openEditModalRef.current(product);
        })
        .catch(() => {})
        .finally(() => {
          const next = new URLSearchParams(searchKey);
          next.delete('productId');
          setSearchParams(next, { replace: true });
        });
    }
  }, [searchKey, setCurrentView, setCollectionTab, setSearchParams]);

  useEffect(() => {
    if (currentView === 'overview') {
      fetchProviderData();
      fetchOrders();
    } else if (currentView === 'orders') {
      fetchOrders();
    } else if (currentView === 'collections') {
      fetchCategories();
      fetchServiceCategories();
      fetchActiveCampaign();
    } else if (currentView === 'payouts') {
      fetchPayouts();
    } else if (currentView === 'inventory') {
      fetchInventoryData();
    } else if (['profile', 'portfolio', 'calendar', 'vouchers', 'reviews', 'trust', 'analytics', 'role-management'].includes(currentView)) {
      fetchProviderData();
    }
  }, [currentView]);

  const { socket } = useSocket();
  const [chatUnreadCount, setChatUnreadCount] = React.useState(0);
  const [supportRoomId, setSupportRoomId] = React.useState<string | null>(null);
  const [supportChatRequest, setSupportChatRequest] = React.useState(0);

  const handleOpenSupportChat = React.useCallback(async () => {
    try {
      const room = await chatService.getOrCreateSupportRoom();
      setSupportRoomId(room.id);
      setSupportChatRequest((current) => current + 1);
      setCurrentView('chat');
    } catch (error: any) {
      toast.error(error?.message || 'Không thể mở cuộc trò chuyện hỗ trợ với Admin.');
    }
  }, [setCurrentView, toast]);

  const refreshChatUnreadCount = React.useCallback(async () => {
    try {
      const rooms = await chatService.getRooms();
      setChatUnreadCount(
        rooms.reduce((total, room) => total + (room.unreadCount || 0), 0),
      );
    } catch {
      setChatUnreadCount(0);
    }
  }, []);

  useEffect(() => {
    refreshChatUnreadCount();
  }, [refreshChatUnreadCount]);

  useEffect(() => {
    if (!socket) return;
    socket.on('room_update', refreshChatUnreadCount);
    socket.on('messages_read', refreshChatUnreadCount);
    return () => {
      socket.off('room_update', refreshChatUnreadCount);
      socket.off('messages_read', refreshChatUnreadCount);
    };
  }, [socket, refreshChatUnreadCount]);

  const fetchOrdersRef = useRef(fetchOrders);

  useEffect(() => { fetchOrdersRef.current = fetchOrders; });

  useEffect(() => {
    if (!socket) return;
    const handler = (_payload: { bookingId: string; status: string }) => {
      fetchOrdersRef.current(true);
    };
    socket.on('booking_updated', handler);
    return () => { socket.off('booking_updated', handler); };
  }, [socket]);

  // Auto-refresh when tab becomes visible or focused (e.g. user switched from Customer tab)
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        fetchOrdersRef.current(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleVisibility);
    };
  }, []);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => setDebouncedProdSearch(prodSearch.trim()), 300);
    return () => window.clearTimeout(timeoutId);
  }, [prodSearch, setDebouncedProdSearch]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => setDebouncedInvSearch(invSearch.trim()), 300);
    return () => window.clearTimeout(timeoutId);
  }, [invSearch, setDebouncedInvSearch]);

  useEffect(() => {
    if (currentView === 'collections' && collectionTab === 'products') {
      fetchProducts();
    }
  }, [currentView, collectionTab, debouncedProdSearch, prodSortBy, prodPage, prodSizeFilter, prodColorFilter]);

  useEffect(() => {
    if (currentView === 'collections' && collectionTab === 'inventory') {
      fetchInventoryData();
    }
  }, [currentView, collectionTab]);
  // Inventory search, filters, sorting and paging run client-side in InventoryItemGroups,
  // so changing them no longer refetches the item list.

  const roleFilteredOrders = React.useMemo(() => {
    if (hasAodaiCapability && !hasPhotographyCapability) {
      return orders.filter(o => o.bookingType === 'AODAI_RENTAL' || orderHasRentalItems(o));
    }
    if (hasPhotographyCapability && !hasAodaiCapability) {
      return orders.filter(o => o.bookingType === 'PHOTOGRAPHY');
    }
    return orders;
  }, [orders, hasAodaiCapability, hasPhotographyCapability]);

  const handleOverviewNavigate = React.useCallback((rawView: string, options?: OverviewNavigateOptions) => {
    const normalizedView = (rawView === 'rental-operations' ? 'orders' : rawView) as Parameters<typeof setCurrentView>[0];
    const taskType = options?.taskType;

    if (taskType === 'RETURN_OVERDUE') {
      setOrderTab(getRentalOrderTabId('OVERDUE'));
      if (hasAodaiCapability && hasPhotographyCapability) {
        setBookingTypeFilter('HAS_RENTAL');
      }
      setOrderMonthFilter('');
      setActivePage(1);
      setCurrentView('orders');
      return;
    }

    if (taskType === 'RETURN_DUE') {
      setOrderTab(getRentalOrderTabId('RETURN_DUE_TODAY'));
      if (hasAodaiCapability && hasPhotographyCapability) {
        setBookingTypeFilter('HAS_RENTAL');
      }
      setOrderMonthFilter('');
      setActivePage(1);
      setCurrentView('orders');
      return;
    }

    if (taskType === 'CONFIRM_BOOKING') {
      setOrderTab('Chờ xử lý');
      setOrderMonthFilter('');
      setActivePage(1);
      setCurrentView('orders');
      return;
    }

    if (normalizedView === 'orders' && options) {
      if (options.orderTab) setOrderTab(options.orderTab);
      if (options.bookingTypeFilter && hasAodaiCapability && hasPhotographyCapability) {
        setBookingTypeFilter(options.bookingTypeFilter);
      }
      if (options.clearMonthFilter) setOrderMonthFilter('');
      setActivePage(1);
    }

    setCurrentView(normalizedView);
  }, [
    hasAodaiCapability,
    hasPhotographyCapability,
    setActivePage,
    setBookingTypeFilter,
    setCurrentView,
    setOrderMonthFilter,
    setOrderTab,
  ]);

  const monthFilteredOrders = React.useMemo(() => {
    if (!orderMonthFilter) return roleFilteredOrders;
    return roleFilteredOrders.filter((order) => {
      let date = order.rawOrderDate || order.createdAt
        ? new Date(order.rawOrderDate || order.createdAt || '')
        : null;
      if (!date || Number.isNaN(date.getTime())) {
        const match = (order.orderDate || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        date = match ? new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1])) : null;
      }
      if (!date || Number.isNaN(date.getTime())) return false;
      const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      return monthKey === orderMonthFilter;
    });
  }, [roleFilteredOrders, orderMonthFilter]);

  const serviceFilteredOrders = React.useMemo(() => {
    if (!hasAodaiCapability || !hasPhotographyCapability || bookingTypeFilter === 'Tất cả') {
      return monthFilteredOrders;
    }
    if (bookingTypeFilter === 'HAS_RENTAL') {
      return monthFilteredOrders.filter(orderHasRentalItems);
    }
    return monthFilteredOrders.filter((order) => order.bookingType === bookingTypeFilter);
  }, [monthFilteredOrders, bookingTypeFilter, hasAodaiCapability, hasPhotographyCapability]);

  const tabs = React.useMemo(() => [
    { label: 'Tất cả', count: serviceFilteredOrders.length },
    { label: 'Chờ xử lý', count: serviceFilteredOrders.filter(o => getBookingStatusGroup(o.rawStatus || o.status) === 'PENDING').length },
    { label: 'Đang thực hiện', count: serviceFilteredOrders.filter(o => getBookingStatusGroup(o.rawStatus || o.status) === 'ACTIVE').length },
    { label: 'Hoàn tất', count: serviceFilteredOrders.filter(o => getBookingStatusGroup(o.rawStatus || o.status) === 'COMPLETED').length },
    { label: 'Đã hủy', count: serviceFilteredOrders.filter(o => getBookingStatusGroup(o.rawStatus || o.status) === 'CANCELLED').length },
  ], [serviceFilteredOrders]);

  const attentionTabs = React.useMemo(() => [
    { label: 'Tranh chấp / Hoàn tiền', count: serviceFilteredOrders.filter(o => getBookingStatusGroup(o.rawStatus || o.status) === 'DISPUTED').length },
    { label: 'Yêu cầu đổi lịch', count: serviceFilteredOrders.filter(o => o.items?.some((item: any) => item?.rescheduleRequest?.status === 'PENDING')).length },
  ], [serviceFilteredOrders]);

  const filteredOrders = serviceFilteredOrders.filter((order) => {
    let matchesStatus = false;
    const group = getBookingStatusGroup(order.rawStatus || order.status);
    const rentalFilter = parseRentalOrderTab(orderTab);
    if (rentalFilter) {
      matchesStatus = orderMatchesRentalFilter(order, rentalFilter);
    } else if (orderTab === 'Tất cả') {
      matchesStatus = true;
    } else if (orderTab === 'Yêu cầu đổi lịch') {
      matchesStatus = Boolean(order.items?.some((item: any) => item?.rescheduleRequest?.status === 'PENDING'));
    } else if (orderTab === 'Chờ xử lý') {
      matchesStatus = group === 'PENDING';
    } else if (orderTab === 'Đang thực hiện') {
      matchesStatus = group === 'ACTIVE';
    } else if (orderTab === 'Hoàn thành' || orderTab === 'Hoàn tất') {
      matchesStatus = group === 'COMPLETED';
    } else if (orderTab === 'Đã hủy') {
      matchesStatus = group === 'CANCELLED';
    } else if (orderTab === 'Tranh chấp / Hoàn tiền') {
      matchesStatus = group === 'DISPUTED';
    } else {
      matchesStatus = getOrderGroup(order.rawStatus || order.status) === orderTab;
    }
    return matchesStatus;
  });

  const monthlyRevenue = React.useMemo(() => {
    const now = new Date();
    return orders
      .filter(o => {
        let d: Date | null = o.rawOrderDate ? new Date(o.rawOrderDate) : null;
        if (!d || isNaN(d.getTime())) {
          const parts = (o.orderDate || '').split(' ');
          const datePart = parts[parts.length - 1];
          if (datePart && datePart.includes('/')) {
            const [day, month, year] = datePart.split('/').map(Number);
            if (day && month && year) {
              d = new Date(year, month - 1, day);
            }
          }
        }
        const isCompleted = normalizeBookingStatusCode(o.rawStatus || o.status) === 'COMPLETED';
        return isCompleted && d && !isNaN(d.getTime()) && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      })
      .reduce((sum, o) => sum + (o.totalAmount ?? 0), 0);
  }, [orders]);

  const renderInventoryView = () => <InventoryPanel {...{ inventorySummary, invSummaryPage, invSearch, setInvSearch, invStatusFilter, setInvStatusFilter, invConditionFilter, setInvConditionFilter, invSortBy, setInvSortBy, isLoadingInventory, variantBusy, setVariantEditRow, setVariantEditQty, handleRemoveVariant, setInvSummaryPage, inventoryItems, setEditInvItem, setEditInvStatus, setEditInvCondition, setEditInvNotes, setIsEditInventoryOpen, handleDeleteInventoryItem, handleQuickUpdateStatus, handleBulkMarkAvailable, invTotal, invLimit, invPage, setInvPage }} />;

  return (
    <div style={{ display: 'flex', height: '100vh', overflow: 'hidden', fontFamily: 'var(--font-body)', color: 'var(--color-text-primary)', backgroundColor: 'var(--color-light-bg)' }}>
      {/* SIDEBAR */}
      <ProviderSidebar {...{ setCurrentView, currentView, hasAodaiCapability, setCollectionTab, collectionTab, hasPhotographyCapability, navigate, handleLogoutClick, isSidebarCollapsed, toggleSidebar, chatUnreadCount, onOpenSupportChat: handleOpenSupportChat }} />

      {/* MAIN CONTENT AREA */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, height: '100vh', overflowY: 'auto', backgroundColor: 'var(--color-light-bg)' }}>
        {/* TOP BAR */}
        <ProviderHeader {...{ notiRef, setIsNotiOpen, isNotiOpen, fetchNotifications, providerUnreadCount, handleNotiMarkAllAsRead, loadingNoti, notifications, getNotiTypeStyle, handleNotiMarkAsRead, handleNotificationClick: handleProviderNotificationClick, getNotiTimeAgo, setCurrentView, provider, isSidebarCollapsed, toggleSidebar }} />

        {/* CONTENT SWITCH PANEL */}
        <React.Suspense fallback={<DashboardTabLoader />}>
        {(currentView === 'overview' || currentView === 'analytics') && (
          <main style={{ flex: 1, padding: '32px' }}>
            <ProviderOverviewPanel
              provider={provider}
              orders={orders}
              loadingOrders={loadingOrders}
              analyticsData={analyticsData}
              notifications={notifications}
              chartTimeRange={chartTimeRange}
              onPeriodChange={handlePeriodChange}
              onNavigate={handleOverviewNavigate}
            />
          </main>
        )}

        {currentView === 'notifications' && (
          <main style={{ flex: 1, padding: '24px 32px' }}>
            <NotificationsPage
              hideBreadcrumb
              variant="provider"
              onNotificationClick={handleProviderNotificationClick}
            />
          </main>
        )}

        {currentView === 'chat' && (
          <main style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
            <ChatPage
              key={`provider-chat-${supportChatRequest}`}
              embedded
              mode="provider"
              initialRoomId={supportRoomId}
              excludeProviderId={provider?._id}
              onUnreadCountChange={setChatUnreadCount}
            />
          </main>
        )}

        {currentView === 'orders' && (
          <OrdersPanel
            {...{ toast, tabs, attentionTabs, setOrderTab, orderTab, hasAodaiCapability, hasPhotographyCapability, orders, setOrders, filterBaseOrders: monthFilteredOrders, allTimeBaseOrders: roleFilteredOrders, setBookingTypeFilter, bookingTypeFilter, orderMonthFilter, setOrderMonthFilter, monthlyRevenue, loadingOrders, filteredOrders, setSelectedBookingId, setIsDetailModalOpen, setActionMenuId, actionMenuId, resolveRescheduleRequest, changeOrderStatus, setReportingOrder, setSelectedItemId, setIncidentDesc, setIncidentPhotos, setIncidentAmount, setIncidentActionType, activePage, setActivePage, fetchOrders }}
            initialBookingId={pendingOrderBookingId}
            onConsumeInitialBookingId={clearProviderBookingParam}
            currentProviderId={provider?._id || null}
            onOpenChat={() => setCurrentView('chat')}
          />
        )}
        {currentView === 'contracts' && (
          <main style={{ flex: 1, padding: '28px 32px' }}>
            <ProviderContractsPanel />
          </main>
        )}
        {currentView === 'collections' && (
          <CollectionsPanel {...{ collectionTab, openAddModal, setCollectionTab, prodSearch, setProdSearch, setProdPage, prodSizeFilter, setProdSizeFilter, prodColorFilter, setProdColorFilter, prodSortBy, setProdSortBy, loadingProducts, products, openEditModal, handleDuplicateProduct, handleDeleteProduct, prodTotal, prodSummary, prodLimit, prodPage, renderInventoryView, categories, fetchProducts, inventorySummary, toast, provider }} />
        )}

        {currentView === 'profile' && (
          <ServiceProfilePanel {...{ profileHasUnsavedChanges, isLoadingProvider, handleUpdateProfile, profileSection, setProfileSection, businessName, setBusinessName, phone, setPhone, city, setCity, baseLatitude, baseLongitude, addressLine, setAddressLine, setBaseLatitude, setBaseLongitude, hasPhotographyCapability, serviceRadiusKm, setServiceRadiusKm, hasAodaiCapability, useBusinessAddressForPickup, setUseBusinessAddressForPickup, turnaroundSlots, setTurnaroundSlots, pickupLatitude, pickupLongitude, pickupAddressLine, setPickupAddressLine, setPickupLatitude, setPickupLongitude, setCancellationRefundRules, cancellationRefundRules, cancellationAdditionalNotes, setCancellationAdditionalNotes, cancellationPolicySummary, isSavingProfile, coverUrl, setCoverUrl }} />
        )}

        {hasPhotographyCapability && currentView === 'photography-packages' && (
          <PhotographyPackageManager enabled={hasPhotographyCapability} />
        )}

        {hasPhotographyCapability && currentView === 'staff' && (
          <main style={{ flex: 1, padding: '28px 32px' }}>
            <StaffManagementPanel toast={toast} />
          </main>
        )}

        {hasPhotographyCapability && currentView === 'portfolio' && (
          <PortfolioPanel {...{ setIsPortfolioFormOpen, isLoadingProvider, portfolioItems, hoveredItemId, setHoveredItemId, setPreviewPortfolioItem, setPreviewImageIndex, setEditingPortfolioItem, handleDeletePortfolioItem }} />
        )}

        {currentView === 'calendar' && (
          <CalendarPanel {...{
            isLoadingProvider, editingScheduleDay, hasAodaiCapability, hasPhotographyCapability,
            setScheduleCapability, scheduleCapability, setSelectedScheduleDays, selectedScheduleDays,
            toggleScheduleDay, setWorkingHourRanges, workingHourRanges, updateWorkingHourRange,
            setEditingScheduleDay, handleSaveRecurringSchedules, handleCloseRecurringDay, handleOpenRecurringDay, blockedDate, setBlockedDate,
            handleBlockDate, schedules, handleEditRecurringSchedule, handleUnblockDate,
            activeSubNavTab, setActiveSubNavTab, calendarMonth, setCalendarMonth,
            selectedDate, setSelectedDate, blockType, setBlockType, blockSlotStart,
            setBlockSlotStart, blockSlotEnd, setBlockSlotEnd, blockReason, setBlockReason,
            listTab, setListTab, replaceUnselectedDays, setReplaceUnselectedDays, hourlySlotDurationMinutes, setHourlySlotDurationMinutes, orders,
          }} />
        )}

        {currentView === 'vouchers' && (
          <CombosPanel {...{
            isLoadingProvider, hasAodaiCapability, openCampaignModal, activeCampaign,
            handleDeactivateCampaign, submittingCampaign, handleAddVoucher,
            handleCreateOrUpdateVoucher, handleEditVoucher, clearVoucherForm,
            vCode, setVCode, vName, setVName, vDesc, setVDesc, vType, setVType, vValue, setVValue,
            vMaxDiscount, setVMaxDiscount, vMinOrder, setVMinOrder, vUsageLimit, setVUsageLimit,
            vUsageLimitPerUser, setVUsageLimitPerUser, vAudience, setVAudience,
            vStartDate, setVStartDate, vEndDate, setVEndDate, editingVoucherId, setEditingVoucherId,
            isVoucherModalOpen, setIsVoucherModalOpen, vouchers, handleToggleVoucherStatus, handleDeleteVoucher,
            hasPhotographyCapability, handleCreateOrUpdateCombo, editingComboId, cName, setCName,
            cDesc, setCDesc, cProductId, myProductsList, setIsAoDaiModalOpen, cPackageId,
            photoPackages, setIsPackageModalOpen, cDiscount, setCDiscount, cPrice, setCPrice,
            cValidFrom, setCValidFrom, cValidTo, setCValidTo, cMaxUsage, setCMaxUsage,
            cShootPeopleCount, setCShootPeopleCount, inventorySummary, cAoDaiQuantity,
            setCAoDaiQuantity, clearComboForm, isAoDaiModalOpen, aoDaiSearch, setAoDaiSearch,
            setCProductId, isPackageModalOpen, packageSearch, setPackageSearch, setCPackageId,
            combos, handleEditCombo, handleDeleteCombo
          }} />
        )}

        {currentView === 'reviews' && (
          <ReviewsPanel {...{ isLoadingProvider, reviewsData, handleReportReview, setReplyingReviewId, setReplyText }} />
        )}

        {currentView === 'trust' && (
          <TrustPanel {...{ isLoadingProvider, searchCustId, setSearchCustId, handleSearchTrustScore, trustScoreResult, bookingsState, setRatingBooking }} />
        )}

        {currentView === 'payouts' && (
          <PayoutsPanel
            isLoadingProvider={isLoadingProvider}
            isLoadingPayouts={isLoadingPayouts}
            payoutsError={payoutsError}
            payouts={payouts}
            payoutSummary={payoutSummary}
            payoutLifetimeSummary={payoutLifetimeSummary}
            payoutPagination={payoutPagination}
            payoutFilters={payoutFilters}
            fetchPayouts={fetchPayouts}
            setSelectedBookingId={setSelectedBookingId}
            setIsDetailModalOpen={setIsDetailModalOpen}
          />
        )}

        {/* ==================== ROLE MANAGEMENT VIEW ==================== */}
        {currentView === 'role-management' && (
          <RolesPanel
            isLoadingProvider={isLoadingProvider}
            hasAodaiCapability={hasAodaiCapability}
            hasPhotographyCapability={hasPhotographyCapability}
            navigate={navigate}
            provider={provider}
            userFullName={user?.fullName}
            onRefreshProvider={() => fetchProviderData()}
            onNavigateView={setCurrentView}
            toast={toast}
          />
        )}
        </React.Suspense>
      </div>

      {/* -------------------- MODAL: CAMPAIGN MANAGEMENT -------------------- */}
      <CampaignModal {...{ isCampaignModalOpen, setIsCampaignModalOpen, handleCreateCampaign, activeCampaign, handleDeactivateCampaign, campaignOccasion, setCampaignOccasion, campaignType, setCampaignType, campaignPercent, setCampaignPercent, campaignStart, setCampaignStart, campaignEnd, setCampaignEnd, submittingCampaign }} />

      {/* -------------------- MODALS: CREATE & EDIT PRODUCT -------------------- */}
      <ProductWizardModal {...{ isModalOpen, handleWizardCancel, editingProduct, wizardStep, setWizardStep, prodName, setProdName, prodCategoryId, setProdCategoryId, categories, prodStatus, setProdStatus, prodBasePrice, setProdBasePrice, prodDepositAmount, setProdDepositAmount, prodReplacementValue, setProdReplacementValue, prodDescription, setProdDescription, handleImageChange, uploadingImages, prodImages, removeImage, handleVideoChange, uploadingVideos, prodVideos, removeVideo, setAddInvProductId, setIsAddInventoryOpen, editInvSummary, prodSizes, setProdSizes, prodColors, setProdColors, prodMaterials, setProdMaterials, prodCustomTags, setProdCustomTags, customTagInput, setCustomTagInput, variantBusy, setVariantEditRow, setVariantEditQty, handleRemoveVariant, variants, setVariants, updateVariantRow, removeVariantRow, addVariantRow, colorsNeedingImages, prodColorImages, uploadingColor, handleColorImageChange, removeColorImage, createdDraftId, setActiveTagCodes, handleWizardFinish, handleWizardBack, handleWizardNext, handleWizardGoTo, handlePrepareSizeChart, savingDraft, activeTagCodes }} />
      {/* Review reply modal popup */}
      {replyingReviewId && (
        <ReviewReplyModal {...{ handleReplyReview, setReplyingReviewId, replyText, setReplyText }} />
      )}

      {/* Report incident modal popup */}
      {reportingOrder && <IncidentReportModal {...{ reportingOrder, handleSendIncidentReport, setReportingOrder, selectedItemId, setSelectedItemId, incidentActionType, setIncidentActionType, incidentDesc, setIncidentDesc, handleIncidentPhotoUpload, incidentPhotos, setIncidentPhotos, incidentAmount, setIncidentAmount }} />}

      {/* Rate customer modal popup */}
      {ratingBooking && (
        <CustomerRatingModal {...{ handleRateCustomer, setRatingBooking, setCRating, cRating, cComment, setCComment, ratingBooking }} />
      )}

      <PortfolioItemFormModal
        isOpen={isPortfolioFormOpen}
        isSaving={isPortfolioSaving}
        onClose={() => {
          setIsPortfolioFormOpen(false);
          setEditingPortfolioItem(null);
        }}
        onSubmit={handlePortfolioFormSubmit}
        initialValues={editingPortfolioItem ? { title: editingPortfolioItem.title, description: editingPortfolioItem.description || undefined, images: editingPortfolioItem.images } : null}
      />

      {previewPortfolioItem && (
        <PortfolioPreviewModal {...{ setPreviewPortfolioItem, previewPortfolioItem, setPreviewImageIndex, previewImageIndex }} />
      )}

      {/* Booking Details Modal */}
      <BookingDetailModal
        bookingId={selectedBookingId}
        isOpen={isDetailModalOpen}
        onClose={() => setIsDetailModalOpen(false)}
        onCustomerClick={viewCustomerTrust}
        viewerRole="provider"
        onBookingChanged={fetchOrders}
      />

      {/* Modal Nhập Kho Áo Dài */}
      {isAddInventoryOpen && (
        <AddInventoryModal {...{ handleCreateInventoryItem, setIsAddInventoryOpen, addInvProductId, setAddInvProductId, editingProduct, myProductsList, addInvSize, setAddInvSize, addInvColor, setAddInvColor, addInvMaterial, setAddInvMaterial, addInvQuantity, setAddInvQuantity, addInvCondition, setAddInvCondition, addInvNotes, setAddInvNotes }} />
      )}

      {/* Modal Cập Nhật Trạng Thái & Chất Lượng */}
      {isEditInventoryOpen && editInvItem && (
        <EditInventoryModal {...{ handleUpdateInventoryItem, editInvItem, setIsEditInventoryOpen, editInvStatus, setEditInvStatus, editInvCondition, setEditInvCondition, editInvNotes, setEditInvNotes }} />
      )}

      {/* MODAL: SỬA SỐ LƯỢNG CỦA CẢ MỘT BIẾN THỂ */}
      {variantEditRow && (
        <VariantQuantityModal {...{ handleAdjustVariantQuantity, variantEditRow, variantEditQty, setVariantEditQty, setVariantEditRow, variantBusy }} />
      )}
    </div>
  );
};

export default ProviderDashboard;
