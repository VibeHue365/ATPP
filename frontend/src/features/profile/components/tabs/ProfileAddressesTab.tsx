import React from 'react';
import { AddressBook } from '../../../users/components/AddressBook';

export const ProfileAddressesTab: React.FC = () => {
  return (
    // AddressBook brings its own title, description and "Thêm địa chỉ" button, so the card
    // has no extra header (it used to show "Sổ địa chỉ nhận hàng" right above "Sổ địa chỉ").
    <div className="lume-dashboard-card" style={{ gap: '20px' }}>
      <AddressBook embedded />
    </div>
  );
};
