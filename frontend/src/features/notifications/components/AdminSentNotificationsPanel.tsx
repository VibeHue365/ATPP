import React, { useEffect, useMemo, useState } from "react";
import { Edit3, Inbox, MoreHorizontal, Send, Trash2, Users } from "lucide-react";
import { useToast } from "../../../components/feedback/Toast";
import { httpClient } from "../../../services/httpClient";
import { ConfirmModal } from "../../../utils/confirmModal";
import type { AdminNotificationCampaign } from "./AdminNotificationComposer";

interface Props {
  refreshKey: number;
  searchQuery: string;
  onEdit: (campaign: AdminNotificationCampaign) => void;
  onCountChange: (count: number) => void;
}

const segmentLabels: Record<string, string> = {
  CUSTOMER: "Khách hàng",
  PROVIDER_PHOTOGRAPHY: "Nhà cung cấp Photo",
  PROVIDER_AODAI: "Shop áo dài",
  PROVIDER_BOTH: "Both",
};

const getAudienceLabel = (campaign: AdminNotificationCampaign) => {
  if (campaign.audience === "ALL") return "Tất cả người dùng";
  if (campaign.audience === "USERS") {
    return "Tài khoản cụ thể";
  }
  return campaign.segments
    .map((item) => segmentLabels[item] ?? item)
    .join(", ");
};

export const AdminSentNotificationsPanel: React.FC<Props> = ({
  refreshKey,
  searchQuery,
  onEdit,
  onCountChange,
}) => {
  const toast = useToast();
  const [campaigns, setCampaigns] = useState<AdminNotificationCampaign[]>([]);
  const [loadedKey, setLoadedKey] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const loading = loadedKey !== refreshKey;
  const hasLoaded = loadedKey !== null;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await httpClient.get<AdminNotificationCampaign[]>(
          "/notifications/admin/campaigns",
        );
        if (!cancelled) {
          setCampaigns(Array.isArray(data) ? data : []);
        }
      } catch (error: unknown) {
        if (!cancelled) {
          toast.error(
            error instanceof Error && error.message
              ? error.message
              : "Không thể tải lịch sử thông báo đã gửi",
          );
        }
      } finally {
        if (!cancelled) {
          setLoadedKey(refreshKey);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshKey, toast]);

  useEffect(() => {
    if (hasLoaded) {
      onCountChange(campaigns.length);
    }
  }, [hasLoaded, campaigns.length, onCountChange]);

  useEffect(() => {
    if (!openMenuId) return;

    const closeOnOutsideClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest(".admin-sent-notification-actions")) {
        setOpenMenuId(null);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenuId(null);
    };

    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [openMenuId]);

  const filtered = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase("vi");
    if (!query) return campaigns;
    return campaigns.filter(
      (campaign) =>
        campaign.title.toLocaleLowerCase("vi").includes(query) ||
        campaign.content.toLocaleLowerCase("vi").includes(query) ||
        getAudienceLabel(campaign).toLocaleLowerCase("vi").includes(query),
    );
  }, [campaigns, searchQuery]);

  const remove = async (campaign: AdminNotificationCampaign) => {
    const confirmation = await ConfirmModal.delete(
      "Xóa thông báo đã gửi?",
      "Thông báo này sẽ bị xóa khỏi lịch sử Admin và khỏi danh sách của toàn bộ người nhận.",
    );
    if (!confirmation.isConfirmed) return;

    setDeletingId(campaign.id);
    try {
      await httpClient.delete(`/notifications/admin/campaigns/${campaign.id}`);
      setCampaigns((current) =>
        current.filter((item) => item.id !== campaign.id),
      );
      toast.success("Đã xóa thông báo");
    } catch (error: unknown) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : "Không thể xóa thông báo",
      );
    } finally {
      setDeletingId(null);
    }
  };

  if (loading) {
    return (
      <div className="admin-sent-notifications-state">
        <div className="admin-sent-notifications-spinner" />
        <p>Đang tải thông báo đã gửi...</p>
      </div>
    );
  }

  if (filtered.length === 0) {
    return (
      <div className="admin-sent-notifications-state">
        <Inbox size={48} />
        <h3>Chưa có thông báo hệ thống</h3>
        <p>
          {searchQuery
            ? "Không tìm thấy thông báo phù hợp."
            : "Các thông báo do Admin gửi sẽ xuất hiện tại đây."}
        </p>
      </div>
    );
  }

  return (
    <div className="admin-sent-notifications-list">
      {filtered.map((campaign) => (
        <article key={campaign.id} className="admin-sent-notification-card">
          <div className="admin-sent-notification-icon">
            <Send size={18} />
          </div>
          <div className="admin-sent-notification-body">
            <div className="admin-sent-notification-heading">
              <div>
                <h3>{campaign.title}</h3>
                <span className="admin-sent-notification-audience">
                  <Users size={12} /> {getAudienceLabel(campaign)} ·{" "}
                  {campaign.recipientCount} người nhận
                </span>
              </div>
              <time dateTime={campaign.sentAt}>
                {new Date(campaign.sentAt).toLocaleString("vi-VN", {
                  hour: "2-digit",
                  minute: "2-digit",
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                })}
              </time>
            </div>
            <p>{campaign.content}</p>
          </div>
          <div className="admin-sent-notification-actions">
            <button
              type="button"
              className="admin-sent-notification-menu-trigger"
              aria-label="Mở menu thao tác"
              aria-haspopup="menu"
              aria-expanded={openMenuId === campaign.id}
              onClick={() =>
                setOpenMenuId((current) =>
                  current === campaign.id ? null : campaign.id,
                )
              }
              title="Thao tác"
            >
              <MoreHorizontal size={18} />
            </button>
            {openMenuId === campaign.id && (
              <div className="admin-sent-notification-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenuId(null);
                    onEdit(campaign);
                  }}
                >
                  <Edit3 size={15} /> Sửa và gửi lại
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="danger"
                  disabled={deletingId === campaign.id}
                  onClick={() => {
                    setOpenMenuId(null);
                    void remove(campaign);
                  }}
                >
                  <Trash2 size={15} />
                  {deletingId === campaign.id ? "Đang xóa" : "Xóa"}
                </button>
              </div>
            )}
          </div>
        </article>
      ))}
    </div>
  );
};
