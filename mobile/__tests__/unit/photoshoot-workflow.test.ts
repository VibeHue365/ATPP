import {
  getActivePhotoshootSchedules,
  getOrderPhotoWorkflowState,
  resolveScheduleExecutionMode,
} from '@/utils/photoshootWorkflow';

describe('mobile photoshootWorkflow helper', () => {
  it('detects OWNER_SELF check-in and finish requirements for photography-only orders', () => {
    const order = {
      _id: 'bk-1',
      bookingType: 'PHOTOGRAPHY',
      items: [{ _id: 'it-1', itemType: 'PHOTOGRAPHY_PACKAGE' }],
      schedules: [
        {
          _id: 'sch-1',
          scheduleType: 'PHOTOSHOOT',
          status: 'CONFIRMED',
          executionMode: 'OWNER_SELF',
        },
      ],
    };

    const state = getOrderPhotoWorkflowState(order);
    expect(state.isPhotoOnly).toBe(true);
    expect(state.executionMode).toBe('OWNER_SELF');
    expect(state.needsOwnerCheckIn).toBe(true);
    expect(state.needsStaffCheckIn).toBe(false);
    expect(state.needsFinishShoot).toBe(true);
  });

  it('detects ASSIGNED_STAFF check-in gate and clears finish gate after shootFinishedAt', () => {
    const uncheckedOrder = {
      _id: 'bk-2',
      bookingType: 'PHOTOGRAPHY',
      items: [{ _id: 'it-2', itemType: 'PHOTOGRAPHY_PACKAGE' }],
      schedules: [
        {
          _id: 'sch-cancelled',
          scheduleType: 'PHOTOSHOOT',
          status: 'CANCELLED',
        },
        {
          _id: 'sch-2',
          scheduleType: 'PHOTOSHOOT',
          status: 'CONFIRMED',
          executionMode: 'ASSIGNED_STAFF',
          assignedStaffId: 'staff-1',
          assignedStaffSnapshot: { linkedUserId: 'user-staff-1' },
        },
      ],
    };

    expect(getActivePhotoshootSchedules(uncheckedOrder.schedules)).toHaveLength(1);
    expect(resolveScheduleExecutionMode(uncheckedOrder.schedules[1])).toBe('ASSIGNED_STAFF');

    const beforeCheckIn = getOrderPhotoWorkflowState(uncheckedOrder);
    expect(beforeCheckIn.needsStaffCheckIn).toBe(true);
    expect(beforeCheckIn.allCheckedIn).toBe(false);

    const finishedOrder = {
      ...uncheckedOrder,
      schedules: [
        {
          ...uncheckedOrder.schedules[1],
          checkedInAt: '2026-12-06T08:00:00Z',
          checkInPhotoUrl: 'https://cdn.example.com/checkin.jpg',
          shootFinishedAt: '2026-12-06T10:00:00Z',
        },
      ],
    };
    const afterFinish = getOrderPhotoWorkflowState(finishedOrder);
    expect(afterFinish.allCheckedIn).toBe(true);
    expect(afterFinish.allFinished).toBe(true);
    expect(afterFinish.needsFinishShoot).toBe(false);
  });
});
