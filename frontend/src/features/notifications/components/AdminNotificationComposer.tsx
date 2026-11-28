import React, { useEffect, useMemo, useState } from "react";
import { BellPlus, Check, Search, Send, Users, X } from "lucide-react";
import { useToast } from "../../../components/feedback/Toast";
import { httpClient } from "../../../services/httpClient";

export type AdminCampaignAudience = "ALL" | "SEGMENTS" | "USERS";

export interface AdminNotificationRecipient {
  id: string;
  userCode?: string | null;
  fullName: string;
  email: string;
  phone?: string | null;
  roles: string[];
  providerSegment?: string | null;
}

export interface AdminNotificationCampaign {
  id: string;
  title: string;
  content: string;
  audience: AdminCampaignAudience;
  segments: string[];
  userIds: string[];
  recipients: AdminNotificationRecipient[];
  recipientCount: number;
  sentAt: string;
  createdAt: string;
  updatedAt: string;
}

interface Props {
  onSent?: () => void | Promise<void>;
  editingCampaign?: AdminNotificationCampaign | null;
  onEditingComplete?: () => void;
}

const SEGMENT_OPTIONS = [
  { value: "CUSTOMER", label: "Khách hàng" },
  { value: "PROVIDER_PHOTOGRAPHY", label: "Nhà cung cấp Photo" },
  { value: "PROVIDER_AODAI", label: "Shop áo dài" },
  { value: "PROVIDER_BOTH", label: "Both" },
];

const audienceOptions: Array<{
  value: AdminCampaignAudience;
  title: string;
  description: string;
}> = [
  {
    value: "ALL",
    title: "Tất cả người dùng",
    description: "Gửi đến mọi tài khoản đang hoạt động",
  },
  {
    value: "SEGMENTS",
    title: "Theo nhóm người dùng",
    description: "Chọn một hoặc nhiều nhóm vai trò",
  },
  {
    value: "USERS",
    title: "Tài khoản cụ thể",
    description: "Tìm và chọn tối đa 100 người nhận",
  },
];

export const AdminNotificationComposer: React.FC<Props> = ({
  onSent,
  editingCampaign,
  onEditingComplete,
}) => {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [audience, setAudience] = useState<AdminCampaignAudience>("ALL");
  const [segments, setSegments] = useState<string[]>([]);
  const [selectedUsers, setSelectedUsers] = useState<
    AdminNotificationRecipient[]
  >([]);
  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState<
    AdminNotificationRecipient[]
  >([]);
  const [searching, setSearching] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open || audience !== "USERS") return;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const params = new URLSearchParams({ limit: "20" });
        if (search.trim()) params.set("keyword", search.trim());
        const data = await httpClient.get<AdminNotificationRecipient[]>(
          `/notifications/admin/recipients?${params}`,
        );
        setSearchResults(Array.isArray(data) ? data : []);
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [open, audience, search]);

  useEffect(() => {
    if (!editingCampaign) return;
    setTitle(editingCampaign.title);
    setContent(editingCampaign.content);
    setAudience(editingCampaign.audience);
    setSegments(editingCampaign.segments ?? []);
    setSelectedUsers(editingCampaign.recipients ?? []);
    setSearch("");
    setSearchResults([]);
    setOpen(true);
  }, [editingCampaign]);

  const selectedIds = useMemo(
    () => new Set(selectedUsers.map((user) => user.id)),
    [selectedUsers],
  );

  const reset = () => {
    setTitle("");
    setContent("");
    setAudience("ALL");
    setSegments([]);
    setSelectedUsers([]);
    setSearch("");
    setSearchResults([]);
  };

  const close = () => {
    if (sending) return;
    setOpen(false);
    reset();
    onEditingComplete?.();
  };

  const toggleSegment = (segment: string) => {
    setSegments((current) =>
      current.includes(segment)
        ? current.filter((item) => item !== segment)
        : [...current, segment],
    );
  };

  const toggleUser = (recipient: AdminNotificationRecipient) => {
    setSelectedUsers((current) => {
      if (current.some((item) => item.id === recipient.id)) {
        return current.filter((item) => item.id !== recipient.id);
      }
      return current.length >= 100 ? current : [...current, recipient];
    });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim() || !content.trim()) {
      toast.error("Vui lòng nhập tiêu đề và nội dung thông báo");
      return;
    }
    if (audience === "SEGMENTS" && segments.length === 0) {
      toast.error("Vui lòng chọn ít nhất một nhóm người nhận");
      return;
    }
    if (audience === "USERS" && selectedUsers.length === 0) {
      toast.error("Vui lòng chọn ít nhất một tài khoản nhận thông báo");
      return;
    }

    setSending(true);
    try {
      const payload = {
        title: title.trim(),
        content: content.trim(),
        audience,
        ...(audience === "SEGMENTS" ? { segments } : {}),
        ...(audience === "USERS"
          ? { userIds: selectedUsers.map((user) => user.id) }
          : {}),
      };
      const result = editingCampaign
        ? await httpClient.patch<{ sentCount: number }>(
            `/notifications/admin/campaigns/${editingCampaign.id}`,
            payload,
          )
        : await httpClient.post<{ sentCount: number }>(
            "/notifications/admin/send",
            payload,
          );
      toast.success(
        editingCampaign
          ? `Đã cập nhật và gửi lại cho ${result.sentCount} người dùng`
          : `Đã gửi thông báo đến ${result.sentCount} người dùng`,
      );
      setOpen(false);
      reset();
      onEditingComplete?.();
      await onSent?.();
    } catch (error: any) {
      toast.error(error?.message || "Không thể gửi thông báo");
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="admin-notification-compose-button"
        onClick={() => setOpen(true)}
      >
        <BellPlus size={15} />
        Tạo thông báo
      </button>

      {open && (
        <div
          className="admin-notification-modal-backdrop"
          role="presentation"
          onMouseDown={close}
        >
          <section
            className="admin-notification-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-notification-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="admin-notification-modal-header">
              <div>
                <h2 id="admin-notification-title">
                  {editingCampaign ? "Cập nhật thông báo" : "Tạo thông báo mới"}
                </h2>
                <p>Soạn nội dung và chọn chính xác đối tượng nhận.</p>
              </div>
              <button
                type="button"
                className="admin-notification-icon-button"
                onClick={close}
                aria-label="Đóng"
              >
                <X size={19} />
              </button>
            </header>

            <form onSubmit={submit} className="admin-notification-form">
              <label>
                <span>
                  Tiêu đề <b>*</b>
                </span>
                <input
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  maxLength={120}
                  placeholder="Ví dụ: Cập nhật chính sách dịch vụ"
                  autoFocus
                />
                <small>{title.length}/120</small>
              </label>

              <label>
                <span>
                  Nội dung <b>*</b>
                </span>
                <textarea
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                  maxLength={2000}
                  rows={5}
                  placeholder="Nhập nội dung thông báo gửi đến người dùng..."
                />
                <small>{content.length}/2000</small>
              </label>

              <fieldset>
                <legend>Người nhận</legend>
                <div className="admin-notification-audience-grid">
                  {audienceOptions.map((option) => (
                    <button
                      type="button"
                      key={option.value}
                      className={audience === option.value ? "is-active" : ""}
                      onClick={() => setAudience(option.value)}
                    >
                      <Users size={17} />
                      <span>
                        <strong>{option.title}</strong>
                        <small>{option.description}</small>
                      </span>
                      {audience === option.value && <Check size={15} />}
                    </button>
                  ))}
                </div>
              </fieldset>

              {audience === "SEGMENTS" && (
                <div className="admin-notification-role-list">
                  {SEGMENT_OPTIONS.map((role) => (
                    <label key={role.value}>
                      <input
                        type="checkbox"
                        checked={segments.includes(role.value)}
                        onChange={() => toggleSegment(role.value)}
                      />
                      <span>{role.label}</span>
                    </label>
                  ))}
                </div>
              )}

              {audience === "USERS" && (
                <div className="admin-notification-recipient-picker">
                  <div className="admin-notification-search">
                    <Search size={15} />
                    <input
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Tìm theo tên, email, số điện thoại hoặc mã người dùng"
                    />
                  </div>
                  {selectedUsers.length > 0 && (
                    <div className="admin-notification-selected-users">
                      {selectedUsers.map((user) => (
                        <button
                          type="button"
                          key={user.id}
                          onClick={() => toggleUser(user)}
                        >
                          {user.fullName}
                          <X size={12} />
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="admin-notification-search-results">
                    {searching ? (
                      <p>Đang tìm người dùng...</p>
                    ) : searchResults.length === 0 ? (
                      <p>Không tìm thấy tài khoản phù hợp.</p>
                    ) : (
                      searchResults.map((user) => (
                        <button
                          type="button"
                          key={user.id}
                          className={
                            selectedIds.has(user.id) ? "is-selected" : ""
                          }
                          onClick={() => toggleUser(user)}
                        >
                          <span>
                            <strong>{user.fullName}</strong>
                            <small>{user.email}</small>
                          </span>
                          <em>
                            {user.providerSegment === "PROVIDER_PHOTOGRAPHY"
                              ? "Photography"
                              : user.providerSegment === "PROVIDER_AODAI"
                                ? "Shop áo dài"
                                : user.providerSegment === "PROVIDER_BOTH"
                                  ? "Both"
                                  : "Khách hàng"}
                          </em>
                          {selectedIds.has(user.id) && <Check size={16} />}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}

              <footer>
                <span>
                  {audience === "ALL" &&
                    "Gửi đến tất cả người dùng đang hoạt động"}
                  {audience === "SEGMENTS" && `${segments.length} nhóm đã chọn`}
                  {audience === "USERS" &&
                    `${selectedUsers.length} tài khoản đã chọn`}
                </span>
                <div>
                  <button type="button" className="secondary" onClick={close}>
                    Hủy
                  </button>
                  <button type="submit" className="primary" disabled={sending}>
                    <Send size={15} />{" "}
                    {sending
                      ? "Đang gửi..."
                      : editingCampaign
                        ? "Cập nhật & gửi lại"
                        : "Gửi thông báo"}
                  </button>
                </div>
              </footer>
            </form>
          </section>
        </div>
      )}
    </>
  );
};
