import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { PortfolioItemFormModal } from '../src/features/photographers/components/PortfolioItemFormModal';

const item = { title: 'Nắng Thu Hoàng Thành', description: 'Mô tả cũ', images: ['/uploads/old.jpg'] };
let rerenderParent: () => void = () => {};

// Like ProviderDashboard: passes a new initialValues object on every render.
function Parent({ onClose }: { onClose: () => void }) {
  const [, setTick] = useState(0);
  rerenderParent = () => setTick((tick) => tick + 1);
  return (
    <PortfolioItemFormModal
      isOpen
      onClose={onClose}
      onSubmit={vi.fn()}
      initialValues={{ title: item.title, description: item.description, images: item.images }}
    />
  );
}

describe('Portfolio item edit modal', () => {
  it('keeps the edited title and description when the dashboard re-renders', () => {
    render(<Parent onClose={vi.fn()} />);
    const title = screen.getByPlaceholderText(/Hoàng Thành Huế/) as HTMLInputElement;
    const description = screen.getByPlaceholderText(/Bối cảnh chụp/) as HTMLTextAreaElement;
    expect(title.value).toBe(item.title);

    fireEvent.change(title, { target: { value: 'Tiêu đề mới' } });
    fireEvent.change(description, { target: { value: 'Mô tả mới' } });
    act(() => rerenderParent()); // e.g. orders refetched after the window regains focus

    expect(title.value).toBe('Tiêu đề mới');
    expect(description.value).toBe('Mô tả mới');
  });

  it('does not close when a press inside the form is released on the backdrop', () => {
    const onClose = vi.fn();
    render(<Parent onClose={onClose} />);
    const backdrop = document.querySelector('.vh-modal-backdrop') as HTMLElement;
    const description = screen.getByPlaceholderText(/Bối cảnh chụp/);

    // Browsers fire the click on the backdrop when mousedown and mouseup land on different elements.
    fireEvent.mouseDown(description);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
