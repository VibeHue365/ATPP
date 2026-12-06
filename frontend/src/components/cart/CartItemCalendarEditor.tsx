import React, { useState, useEffect, useMemo } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { CartItem } from '../../context/CartContext';
import { httpClient } from '../../services/httpClient';
import { formatSingleDate } from '../../utils/dateHelper';
import { normalizeCol } from '../../pages/rentals/product-detail/utils/colorUtils';
import type { ProviderScheduleInfo } from '../../pages/rentals/product-detail/types';
import {
  isTimeSlotOverlap,
  areContiguousSlots,
  buildScheduleInfoFromBusyResponse,
  getDayScheduleFromApi,
} from '../../pages/rentals/product-detail/utils/timeSlotUtils';

interface CartItemCalendarEditorProps {
  item: CartItem;
  realProductList: any[];
  updateCartItemSize: (itemId: string, size: string) => void;
  updateCartItemColor: (itemId: string, color: string) => void;
  updateCartItemDates: (itemId: string, rentalFrom: string, rentalTo: string) => void;
  updateCartItemTimeSlot: (itemId: string, timeSlot: string) => void;
  onClose: () => void;
  toast: {
    error: (msg: string) => void;
    success: (msg: string) => void;
    info: (msg: string) => void;
  };
}

export const CartItemCalendarEditor: React.FC<CartItemCalendarEditorProps> = ({
  item,
  realProductList,
  updateCartItemSize,
  updateCartItemColor,
  updateCartItemDates,
  updateCartItemTimeSlot,
  onClose,
  toast,
}) => {
  const [calendarDate, setCalendarDate] = useState<Date>(new Date());
  const [busyDates, setBusyDates] = useState<string[]>([]);
  const [busySlots, setBusySlots] = useState<{ date: string, timeSlot: string }[]>([]);
  const [variantBookedSlots, setVariantBookedSlots] = useState<
    Record<string, Array<{ date: string; timeSlot: string; purpose?: 'RENTAL' | 'TURNAROUND' }>>
  >({});
  const [providerScheduleInfo, setProviderScheduleInfo] = useState<ProviderScheduleInfo | null>(null);

  const editingItemType = item.rentalType || 'DAILY';

  // Fetch busy dates/slots with AbortController to handle race condition
  useEffect(() => {
    const controller = new AbortController();
    const pId = item.productId || item.id;
    if (!pId) return;

    httpClient.get<any>(`/api/bookings/busy-dates/product/${pId}`, { signal: controller.signal })
      .then(res => {
        setBusyDates(res.bookedDates || []);
        setBusySlots(res.bookedSlots || []);
        setVariantBookedSlots(res.variantBookedSlots || {});
        const built = buildScheduleInfoFromBusyResponse(res);
        if (built) setProviderScheduleInfo(built);
      })
      .catch(err => {
        if (err.name !== 'AbortError') {
          console.error('Error fetching busy dates/slots:', err);
        }
      });

    return () => {
      controller.abort();
    };
  }, [item.productId, item.id]);

  // Set of dates that have hourly bookings
  const hourlyBookedDates = useMemo(() => {
    const dates = new Set<string>();
    const variantKey = item.size && item.color
      ? `${item.size.trim().toUpperCase()}_${normalizeCol(item.color)}`
      : null;

    const hasVariantSlots = variantBookedSlots && Object.keys(variantBookedSlots).length > 0;

    if (variantKey) {
      if (hasVariantSlots) {
        if (variantBookedSlots[variantKey]) {
          variantBookedSlots[variantKey].forEach((s) => {
            if (s.date) dates.add(s.date);
          });
        }
      } else {
        busySlots.forEach((s) => {
          if (s.date) dates.add(s.date);
        });
      }
    } else {
      if (hasVariantSlots) {
        Object.values(variantBookedSlots).forEach((slots) => {
          slots.forEach((s) => {
            if (s.date) dates.add(s.date);
          });
        });
      }
      busySlots.forEach((s) => {
        if (s.date) dates.add(s.date);
      });
    }

    return dates;
  }, [item.size, item.color, variantBookedSlots, busySlots]);

  const effectiveBusyDates = useMemo(() => {
    if (editingItemType === 'DAILY') {
      const combined = new Set([...busyDates, ...hourlyBookedDates]);
      return Array.from(combined);
    }
    return busyDates;
  }, [editingItemType, busyDates, hourlyBookedDates]);

  // Calculate calendar days
  const calendarDays = useMemo(() => {
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    
    let firstDayOfWeek = new Date(year, month, 1).getDay();
    firstDayOfWeek = firstDayOfWeek === 0 ? 6 : firstDayOfWeek - 1; // Align to Monday
    
    const days: any[] = [];
    for (let i = 0; i < firstDayOfWeek; i++) {
      days.push({ day: 0, dateStr: '', isWeekend: false, isAvailable: false, isEmpty: true });
    }
    
    for (let i = 1; i <= daysInMonth; i++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
      const [yNum, mNum, dNum] = dateStr.split('-').map(Number);
      const dayOfWeek = new Date(yNum, mNum - 1, dNum).getDay();

      let isAvailable = !effectiveBusyDates.includes(dateStr) && dateStr >= todayStr;
      const daySchedule = providerScheduleInfo
        ? getDayScheduleFromApi(providerScheduleInfo, dateStr)
        : null;

      if (providerScheduleInfo) {
        if (!providerScheduleInfo.hasSchedule || !daySchedule?.isOpen) {
          isAvailable = false;
        } else if (editingItemType === 'HOURLY' && daySchedule.validSlots.length === 0) {
          isAvailable = false;
        }
      }

      if (isAvailable && editingItemType === 'HOURLY' && dateStr === todayStr) {
        const currentHour = today.getHours();
        const currentMinute = today.getMinutes();
        const slotsForDay = daySchedule ? daySchedule.validSlots : [];
        const hasTimeSlotsLeft = slotsForDay.some(block => {
          const [h, m] = block.start.split(':').map(Number);
          return h > currentHour || (h === currentHour && m > currentMinute);
        });
        isAvailable = isAvailable && hasTimeSlotsLeft;
      }

      days.push({
        day: i,
        dateStr,
        isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
        isAvailable,
        isEmpty: false,
      });
    }
    return days;
  }, [calendarDate, effectiveBusyDates, editingItemType, providerScheduleInfo]);

  const isDateUnavailableForDaily = (dateStr: string) => {
    if (effectiveBusyDates.includes(dateStr)) return true;
    if (providerScheduleInfo) {
      if (!providerScheduleInfo.hasSchedule) return true;
      if (!getDayScheduleFromApi(providerScheduleInfo, dateStr).isOpen) return true;
    }
    return false;
  };

  const handleCalendarDayClick = (dateStr: string) => {
    const clickedDay = calendarDays.find(d => d.dateStr === dateStr);
    if (!clickedDay || !clickedDay.isAvailable) return;

    if (editingItemType === 'HOURLY') {
      updateCartItemDates(item.id, dateStr, dateStr);
    } else {
      if (isDateUnavailableForDaily(dateStr)) {
        toast.error('Ngày này không khả dụng hoặc shop nghỉ!');
        return;
      }
      const currentFrom = item.rentalFrom || item.startDate || '';
      const currentTo = item.rentalTo || item.endDate || '';
      
      if (!currentFrom || (currentFrom && currentTo)) {
        updateCartItemDates(item.id, dateStr, '');
      } else {
        if (dateStr < currentFrom) {
          updateCartItemDates(item.id, dateStr, '');
        } else {
          const [startYear, startMonth, startDay] = currentFrom.split('-').map(Number);
          const [endYear, endMonth, endDay] = dateStr.split('-').map(Number);
          const cursor = new Date(startYear, startMonth - 1, startDay);
          const end = new Date(endYear, endMonth - 1, endDay);
          let blockedDate = '';
          while (cursor <= end) {
            const current = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`;
            if (isDateUnavailableForDaily(current)) {
              blockedDate = current;
              break;
            }
            cursor.setDate(cursor.getDate() + 1);
          }
          if (blockedDate) {
            toast.error(`Khoảng thời gian chọn có ngày không khả dụng (${blockedDate}).`);
            return;
          }
          updateCartItemDates(item.id, currentFrom, dateStr);
        }
      }
    }
  };

  const bookedSlotsOnSelectedDate = useMemo(() => {
    const singleDate = item.rentalFrom || item.startDate || '';
    if (!singleDate) return [];
    const variantKey = item.size && item.color
      ? `${item.size.trim().toUpperCase()}_${normalizeCol(item.color)}`
      : null;

    const hasVariantSlots = variantBookedSlots && Object.keys(variantBookedSlots).length > 0;
    let relevantSlots: Array<{ date: string; timeSlot: string }> = [];

    if (variantKey) {
      if (hasVariantSlots) {
        relevantSlots = variantBookedSlots[variantKey] || [];
      } else {
        relevantSlots = busySlots;
      }
    } else {
      relevantSlots = busySlots;
    }

    const filtered = relevantSlots
      .filter((s) => s.date === singleDate)
      .map((s) => s.timeSlot);

    return Array.from(new Set(filtered));
  }, [item.rentalFrom, item.startDate, item.size, item.color, busySlots, variantBookedSlots]);

  const selectedDateStr = item.rentalFrom || item.startDate || '';
  const slotsForSelectedDate = useMemo(() => {
    if (!selectedDateStr) return [];
    const daySchedule = getDayScheduleFromApi(providerScheduleInfo, selectedDateStr);
    return daySchedule.isOpen ? daySchedule.validSlots : [];
  }, [providerScheduleInfo, selectedDateStr]);

  const startSlotIndex = useMemo(() => {
    const startTime = item.startTime || '';
    return slotsForSelectedDate.findIndex(s => s.start === startTime);
  }, [slotsForSelectedDate, item.startTime]);

  const endSlotIndex = useMemo(() => {
    const endTime = item.endTime || '';
    return slotsForSelectedDate.findIndex(s => s.end === endTime);
  }, [slotsForSelectedDate, item.endTime]);

  const handleSlotClick = (i: number) => {
    const block = slotsForSelectedDate[i];
    if (!block) return;
    const singleDate = item.rentalFrom || item.startDate || '';

    const isBusy = bookedSlotsOnSelectedDate.some(bookedSlot =>
      isTimeSlotOverlap(`${block.start}-${block.end}`, bookedSlot)
    );
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const isPast = singleDate === todayStr && (() => {
      const [sh, sm] = block.start.split(':').map(Number);
      return sh < today.getHours() || (sh === today.getHours() && sm <= today.getMinutes());
    })();

    if (isBusy || isPast) return;

    const currentStartTime = item.startTime || '';
    const currentStartIdx = slotsForSelectedDate.findIndex(s => s.start === currentStartTime);

    if (currentStartIdx === -1 || currentStartIdx !== endSlotIndex || i < currentStartIdx) {
      updateCartItemTimeSlot(item.id, `${block.start}-${block.end}`);
    } else {
      if (!areContiguousSlots(slotsForSelectedDate, currentStartIdx, i)) {
        toast.error('Không thể chọn khung giờ xuyên qua giờ nghỉ của cửa hàng!');
        updateCartItemTimeSlot(item.id, `${block.start}-${block.end}`);
        return;
      }
      let hasBusyOrPastInRange = false;
      for (let idx = currentStartIdx; idx <= i; idx++) {
        const checkBlock = slotsForSelectedDate[idx];
        const checkBusy = bookedSlotsOnSelectedDate.some(bookedSlot =>
          isTimeSlotOverlap(`${checkBlock.start}-${checkBlock.end}`, bookedSlot)
        );
        const checkPast = singleDate === todayStr && (() => {
          const [sh, sm] = checkBlock.start.split(':').map(Number);
          return sh < today.getHours() || (sh === today.getHours() && sm <= today.getMinutes());
        })();
        if (checkBusy || checkPast) {
          hasBusyOrPastInRange = true;
          break;
        }
      }

      if (hasBusyOrPastInRange) {
        toast.error('Khoảng thời gian chọn chứa khung giờ đã bận hoặc đã qua!');
        updateCartItemTimeSlot(item.id, `${block.start}-${block.end}`);
      } else {
        const targetStartTime = slotsForSelectedDate[currentStartIdx].start;
        const targetEndTime = slotsForSelectedDate[i].end;
        updateCartItemTimeSlot(item.id, `${targetStartTime}-${targetEndTime}`);
      }
    }
  };

  // Reset and auto-select first available slot when date or schedule changes
  useEffect(() => {
    if (editingItemType !== 'HOURLY') return;
    const singleDate = item.rentalFrom || item.startDate || '';
    if (!singleDate) return;

    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    const isSlotAvailable = (block: { start: string; end: string }) => {
      const isBusy = bookedSlotsOnSelectedDate.some(bookedSlot =>
        isTimeSlotOverlap(`${block.start}-${block.end}`, bookedSlot)
      );
      const isPast = singleDate === todayStr && (() => {
        const [sh, sm] = block.start.split(':').map(Number);
        return sh < today.getHours() || (sh === today.getHours() && sm <= today.getMinutes());
      })();
      return !isBusy && !isPast;
    };

    const currentStartTime = item.startTime || '';
    const currentEndTime = item.endTime || '';
    const curStartIdx = slotsForSelectedDate.findIndex(s => s.start === currentStartTime);
    const curEndIdx = slotsForSelectedDate.findIndex(s => s.end === currentEndTime);

    let isCurrentValid =
      curStartIdx !== -1 &&
      curEndIdx !== -1 &&
      curStartIdx <= curEndIdx &&
      areContiguousSlots(slotsForSelectedDate, curStartIdx, curEndIdx);

    if (isCurrentValid) {
      for (let idx = curStartIdx; idx <= curEndIdx; idx++) {
        if (!isSlotAvailable(slotsForSelectedDate[idx])) {
          isCurrentValid = false;
          break;
        }
      }
    }

    if (!isCurrentValid) {
      const firstAvailableIndex = slotsForSelectedDate.findIndex(isSlotAvailable);
      if (firstAvailableIndex !== -1) {
        updateCartItemTimeSlot(item.id, `${slotsForSelectedDate[firstAvailableIndex].start}-${slotsForSelectedDate[firstAvailableIndex].end}`);
      } else if (currentStartTime || currentEndTime) {
        updateCartItemTimeSlot(item.id, '');
      }
    }
  }, [item.rentalFrom, item.startDate, bookedSlotsOnSelectedDate, editingItemType, slotsForSelectedDate]);

  const dbProd = useMemo(() => {
    return realProductList.find(p => p._id === item.productId || p._id === item.id);
  }, [realProductList, item.productId, item.id]);

  const sizes: string[] = dbProd?.sizes || ['S', 'M', 'L', 'XL'];
  const colors: string[] = dbProd?.colors || [];

  return (
    <div style={{
      backgroundColor: '#FAF8F5',
      border: '1px solid #E8D9C0',
      borderRadius: '8px',
      padding: '14px 16px',
      display: 'flex',
      flexDirection: 'column',
      gap: '12px',
      marginTop: '4px',
      animation: 'fadeIn 0.2s ease'
    }}>
      {/* Size selector */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <label style={{ fontSize: '11px', fontWeight: 700, color: '#8E1B2E', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Kích cỡ</label>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {sizes.map(sz => (
            <button
              key={sz}
              type="button"
              onClick={() => updateCartItemSize(item.id, sz)}
              style={{
                padding: '5px 12px',
                borderRadius: '4px',
                border: `1.5px solid ${(item.size || '').toUpperCase() === sz.toUpperCase() ? '#8E1B2E' : '#D5C2AD'}`,
                backgroundColor: (item.size || '').toUpperCase() === sz.toUpperCase() ? '#8E1B2E' : 'white',
                color: (item.size || '').toUpperCase() === sz.toUpperCase() ? 'white' : '#5D4037',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                transition: 'all 0.15s'
              }}
            >
              {sz}
            </button>
          ))}
        </div>
      </div>

      {/* Color selector */}
      {colors.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <label style={{ fontSize: '11px', fontWeight: 700, color: '#8E1B2E', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Màu sắc</label>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {colors.map(cl => (
              <button
                key={cl}
                type="button"
                onClick={() => updateCartItemColor(item.id, cl)}
                style={{
                  padding: '5px 12px',
                  borderRadius: '4px',
                  border: `1.5px solid ${(item.color || '').toUpperCase() === cl.toUpperCase() ? '#8E1B2E' : '#D5C2AD'}`,
                  backgroundColor: (item.color || '').toUpperCase() === cl.toUpperCase() ? '#8E1B2E' : 'white',
                  color: (item.color || '').toUpperCase() === cl.toUpperCase() ? 'white' : '#5D4037',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  transition: 'all 0.15s'
                }}
              >
                {cl}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Calendar & Timeslot Grid */}
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
        backgroundColor: '#FFFFFF',
        border: '1px solid #EAE1D4',
        borderRadius: '8px',
        padding: '16px',
        marginTop: '8px'
      }}>
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: '20px',
          alignItems: 'start'
        }}>
          {/* Calendar Section */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
              <button
                type="button"
                onClick={() => { const d = new Date(calendarDate); d.setMonth(d.getMonth() - 1); setCalendarDate(d); }}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px', color: '#8E1B2E', display: 'flex', alignItems: 'center' }}
              >
                <ChevronLeft size={16} />
              </button>
              <span style={{ fontSize: '13px', fontWeight: 750, color: '#2D2926' }}>
                Tháng {calendarDate.getMonth() + 1}, {calendarDate.getFullYear()}
              </span>
              <button
                type="button"
                onClick={() => { const d = new Date(calendarDate); d.setMonth(d.getMonth() + 1); setCalendarDate(d); }}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px', color: '#8E1B2E', display: 'flex', alignItems: 'center' }}
              >
                <ChevronRight size={16} />
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '4px', textAlign: 'center' }}>
              {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((w) => (
                <span key={w} style={{ fontSize: '10px', fontWeight: 800, color: '#8C827A', padding: '2px 0' }}>{w}</span>
              ))}
              {calendarDays.map((d, idx) => {
                if (d.isEmpty) return <div key={`e-${idx}`} />;
                
                const startDateVal = item.rentalFrom || item.startDate || '';
                const endDateVal = item.rentalTo || item.endDate || '';
                
                const isDaySelected = editingItemType === 'HOURLY'
                  ? startDateVal === d.dateStr
                  : (startDateVal === d.dateStr || endDateVal === d.dateStr);
                  
                const isDayInRange = editingItemType === 'DAILY' && startDateVal && endDateVal && d.dateStr > startDateVal && d.dateStr < endDateVal;
                
                return (
                  <button
                    key={d.day}
                    type="button"
                    disabled={!d.isAvailable}
                    onClick={() => handleCalendarDayClick(d.dateStr)}
                    style={{
                      aspectRatio: '1',
                      border: isDaySelected ? '1.5px solid #8E1B2E' : '1px solid transparent',
                      borderRadius: '6px',
                      backgroundColor: isDaySelected
                        ? '#8E1B2E'
                        : isDayInRange
                          ? '#FFF0F1'
                          : !d.isAvailable
                            ? '#F5F5F5'
                            : d.isWeekend
                              ? '#FAF8F5'
                              : '#FFFFFF',
                      color: !d.isAvailable
                        ? '#CCCCCC'
                        : isDaySelected
                          ? '#FFFFFF'
                          : isDayInRange
                            ? '#8E1B2E'
                            : '#4A4440',
                      fontWeight: isDaySelected || isDayInRange ? 700 : 500,
                      fontSize: '11px',
                      cursor: !d.isAvailable ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      transition: 'all 0.15s ease',
                      padding: 0
                    }}
                  >
                    {d.day}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Time Slots Section (HOURLY) or Info Section (DAILY) */}
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
            {editingItemType === 'HOURLY' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, color: '#8C827A', textTransform: 'uppercase', letterSpacing: '0.05em' }}>CHỌN GIỜ THUÊ (MỖI Ô 2 TIẾNG)</span>
                {slotsForSelectedDate.length === 0 ? (
                  <div style={{ padding: '12px', borderRadius: '6px', backgroundColor: '#FAF8F5', border: '1px dashed #D7CCC8', fontSize: '12px', color: '#8C827A', textAlign: 'center' }}>
                    Không có khung giờ khả dụng theo lịch cửa hàng.
                  </div>
                ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px' }}>
                  {slotsForSelectedDate.map((block, idx) => {
                    const singleDate = item.rentalFrom || item.startDate || '';
                    const isBusy = bookedSlotsOnSelectedDate.some(bookedSlot =>
                      isTimeSlotOverlap(`${block.start}-${block.end}`, bookedSlot)
                    );
                    const today = new Date();
                    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
                    const isPast = singleDate === todayStr && (() => {
                      const [sh, sm] = block.start.split(':').map(Number);
                      return sh < today.getHours() || (sh === today.getHours() && sm <= today.getMinutes());
                    })();

                    const isSelected = startSlotIndex !== -1 && endSlotIndex !== -1 && idx >= startSlotIndex && idx <= endSlotIndex;

                    return (
                      <button
                        key={block.label}
                        type="button"
                        disabled={isBusy || isPast}
                        onClick={() => handleSlotClick(idx)}
                        style={{
                          padding: '6px 4px',
                          borderRadius: '6px',
                          fontSize: '11px',
                          fontWeight: 700,
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: '2px',
                          cursor: (isBusy || isPast) ? 'not-allowed' : 'pointer',
                          backgroundColor: isSelected
                            ? '#8E1B2E'
                            : (isBusy || isPast)
                              ? '#EAEAE8'
                              : '#FFFFFF',
                          color: isSelected
                            ? '#FFFFFF'
                            : (isBusy || isPast)
                              ? '#A0A09E'
                              : '#5D4037',
                          border: isSelected
                            ? '1.5px solid #8E1B2E'
                            : '1.5px solid rgba(45, 41, 38, 0.15)',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <span>{block.label}</span>
                        <span style={{ fontSize: '8px', fontWeight: 600, opacity: 0.85 }}>
                          {isBusy ? 'Đã bận' : isPast ? 'Đã qua' : isSelected ? 'Đã chọn' : 'Trống'}
                        </span>
                      </button>
                    );
                  })}
                </div>
                )}
              </div>
            ) : (
              <div style={{
                backgroundColor: '#FAF8F5',
                border: '1px solid #EAE1D4',
                borderRadius: '6px',
                padding: '12px',
                fontSize: '12px',
                color: '#5D4037',
                lineHeight: 1.5
              }}>
                <div style={{ fontWeight: 700, color: '#8E1B2E', marginBottom: '4px' }}>Thời gian chọn thuê:</div>
                {item.rentalFrom && item.rentalTo ? (
                  <>
                    <div>
                      Từ ngày: <strong>{formatSingleDate(item.rentalFrom)}</strong>
                      {(() => {
                        const pickupTime = getDayScheduleFromApi(providerScheduleInfo, item.rentalFrom!).pickupTime;
                        return pickupTime ? ` (nhận từ ${pickupTime})` : '';
                      })()}
                    </div>
                    <div>
                      Đến ngày: <strong>{formatSingleDate(item.rentalTo)}</strong>
                      {(() => {
                        const returnTime = getDayScheduleFromApi(providerScheduleInfo, item.rentalTo!).returnTime;
                        return returnTime ? ` (trả trước ${returnTime})` : '';
                      })()}
                    </div>
                    <div style={{ marginTop: '6px', fontSize: '11px', fontStyle: 'italic', color: '#8C7355' }}>
                      * Click chọn Ngày nhận đầu tiên, sau đó click Ngày trả.
                    </div>
                  </>
                ) : (
                  <div style={{ fontStyle: 'italic', color: '#8C827A' }}>
                    Vui lòng chọn ngày nhận và ngày trả trên lịch.
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {editingItemType === 'HOURLY' && (
          <span style={{ fontSize: '10px', fontStyle: 'italic', color: '#8C7355', lineHeight: 1.4 }}>
            * Bạn có thể chọn liên tiếp nhiều ô để thuê nhiều giờ (Ví dụ: click ô 9h-11h rồi click ô 11h-13h).
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={onClose}
        style={{
          alignSelf: 'flex-end',
          padding: '5px 14px',
          borderRadius: '6px',
          border: 'none',
          backgroundColor: '#8E1B2E',
          color: 'white',
          fontSize: '12px',
          fontWeight: 700,
          cursor: 'pointer',
          marginTop: '2px'
        }}
      >
        ✓ Xong
      </button>
    </div>
  );
};
