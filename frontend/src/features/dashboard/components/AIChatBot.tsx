import React, { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { httpClient } from '../../../services/httpClient';
import { ArrowUp, Sparkles, Brain, Cpu, Image, LogIn, RotateCcw, X, ThumbsUp, ThumbsDown } from 'lucide-react';
import { useToast } from '../../../components/feedback/Toast';
import { getMediaUrl } from '../../../shared/media/mediaUrl';
import { useAuth } from '../../auth/hooks/useAuth';
import { ROUTES } from '../../../config/routes';

interface RecommendedProduct {
  _id?: string;
  id?: string;
  name: string;
  basePrice?: number;
  depositAmount?: number;
  priceUnit?: string;
  storeName?: string;
  image_url?: string;
  url?: string;
  materials?: string[];
  images?: string[];
}

interface Message {
  sender: 'user' | 'ai';
  text: string;
  image?: string;
  recommended_products?: RecommendedProduct[];
  quick_replies?: string[];
  chatbot_v2?: boolean;
  turn_id?: string;
  feedback?: 'up' | 'down';
  category?: string;
  source?: string;
  confidence?: number;
  requiresAuth?: boolean;
}

const SESSION_ID_STORAGE_KEY = 'tago_stylist_session_id';

function createOpaqueSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function getOrCreateSessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_ID_STORAGE_KEY);
    if (existing) return existing;
    const created = createOpaqueSessionId();
    sessionStorage.setItem(SESSION_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return createOpaqueSessionId();
  }
}

const IS_CHATBOT_V2_UI = false; // Driven by res.chatbot_v2 from ai-service (single source of truth)

function stripMarkdownForDisplay(text: string): string {
  if (!text) return '';
  return text
    .replace(/```[a-zA-Z0-9_-]*\n?/g, '')
    .replace(/```/g, '')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/\*\*(.+?)\*\*/gs, '$1')
    .replace(/__(.+?)__/gs, '$1')
    .replace(/(?<!\w)\*([^\n*]+?)\*(?!\w)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/\*\*|__/g, '')
    .trim();
}

function getCategoryBadgeLabel(category?: string): string {
  switch (category) {
    case 'product_recommendation':
      return 'GỢI Ý MẪU';
    case 'availability':
      return 'KIỂM TRA LỊCH';
    case 'store_info':
      return 'CỬA HÀNG';
    case 'size_guidance':
      return 'CHỌN SIZE';
    case 'pricing':
      return 'GIÁ THUÊ';
    case 'image_guidance':
      return 'TÌM BẰNG ẢNH';
    case 'faq':
      return 'HỎI ĐÁP';
    default:
      return (category || '').replace(/_/g, ' ').toUpperCase();
  }
}

function getSourceBadgeLabel(source?: string): string {
  switch (source) {
    case 'product_search_v2':
    case 'gemini_rag':
      return 'SẢN PHẨM TỪ HỆ THỐNG';
    case 'store_info_v2':
      return 'THÔNG TIN CỬA HÀNG';
    case 'size_tool_v2':
      return 'TƯ VẤN SIZE';
    case 'faq_kb_v2':
      return 'CHÍNH SÁCH & HƯỚNG DẪN';
    case 'gemini_learned':
      return 'GỢI Ý AI';
    case 'offline_fallback':
      return 'CHẾ ĐỘ NGOẠI TUYẾN';
    default:
      return 'TRỢ LÝ TÀGO';
  }
}

interface AIChatBotProps {
  onClose?: () => void;
  storageKey?: string;
  isVisible?: boolean;
}

const DEFAULT_STORAGE_KEY = 'tago_stylist_chat_v1_guest';
const MAX_PERSISTED_MESSAGES = 50;

const WELCOME_MESSAGE: Message = {
  sender: 'ai',
  text: 'Xin chào quý khách. Tôi là Stylist AI của TàGo, đồng hành tư vấn kiểu dáng, chất liệu lụa tơ tằm và phối áo dài tôn vóc dáng riêng biệt của bạn. Bạn đang chuẩn bị trang phục cho dịp nào ạ?',
};

function loadPersistedMessages(storageKey: string): Message[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [WELCOME_MESSAGE];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return [WELCOME_MESSAGE];
    const valid = parsed.filter(
      (item): item is Message =>
        Boolean(item) &&
        (item.sender === 'user' || item.sender === 'ai') &&
        typeof item.text === 'string',
    );
    return valid.length > 0 ? valid.slice(-MAX_PERSISTED_MESSAGES) : [WELCOME_MESSAGE];
  } catch {
    return [WELCOME_MESSAGE];
  }
}

function persistMessages(storageKey: string, messages: Message[]): void {
  const trimmed = messages.slice(-MAX_PERSISTED_MESSAGES);
  try {
    localStorage.setItem(storageKey, JSON.stringify(trimmed));
  } catch {
    // Quota exceeded (often due to base64 image previews): strip data URLs and retry so text history is never lost.
    try {
      const compact = trimmed.map((msg) =>
        msg.image && msg.image.startsWith('data:')
          ? { ...msg, image: undefined }
          : msg,
      );
      localStorage.setItem(storageKey, JSON.stringify(compact));
    } catch {
      // Ignore storage failures in private browsing modes
    }
  }
}

export const AIChatBot: React.FC<AIChatBotProps> = ({
  onClose,
  storageKey = DEFAULT_STORAGE_KEY,
  isVisible = true,
}) => {
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated } = useAuth();

  const handleGoToLogin = () => {
    onClose?.();
    navigate(ROUTES.LOGIN, {
      state: {
        from: location,
        message: 'Vui lòng đăng nhập để trò chuyện cùng TàGo Stylist AI.',
      },
    });
  };
  const [messages, setMessages] = useState<Message[]>(() =>
    loadPersistedMessages(storageKey),
  );
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string>(() => getOrCreateSessionId());
  const [pendingDownIdx, setPendingDownIdx] = useState<number | null>(null);
  const [downReason, setDownReason] = useState<'wrong_info' | 'tone' | 'other'>('wrong_info');
  const [selectedImage, setSelectedImage] = useState<{ base64: string; mimeType: string; previewUrl: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  };

  useEffect(() => {
    persistMessages(storageKey, messages);
  }, [storageKey, messages]);

  useEffect(() => {
    if (isVisible) {
      scrollToBottom();
    }
  }, [messages, isLoading, isVisible]);

  const handleResetConversation = () => {
    if (isLoading) return;
    setMessages([WELCOME_MESSAGE]);
    setInput('');
    setSelectedImage(null);
    setPendingDownIdx(null);
    const nextSid = createOpaqueSessionId();
    setSessionId(nextSid);
    try {
      sessionStorage.setItem(SESSION_ID_STORAGE_KEY, nextSid);
    } catch {
      // Ignore storage failures
    }
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // Ignore storage failures
    }
    toast.info('Đã bắt đầu cuộc trò chuyện mới.');
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      toast.warning('Vui lòng chọn tệp hình ảnh hợp lệ.');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      toast.warning('Kích thước ảnh tối đa là 5MB.');
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      const base64String = reader.result as string;
      const base64Data = base64String.split(',')[1];
      setSelectedImage({
        base64: base64Data,
        mimeType: file.type,
        previewUrl: base64String,
      });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleRemoveImage = () => {
    setSelectedImage(null);
  };

  const handleSend = async (textToSend?: string) => {
    const text = (textToSend || input).trim();
    if (!text && !selectedImage) return;

    if (!textToSend) {
      setInput('');
    }

    const imgToSend = selectedImage;
    if (imgToSend) {
      setSelectedImage(null);
    }

    setMessages((prev) => [
      ...prev,
      {
        sender: 'user',
        text,
        image: imgToSend ? imgToSend.previewUrl : undefined,
      },
    ]);

    if (!isAuthenticated) {
      setMessages((prev) => [
        ...prev,
        {
          sender: 'ai',
          text: 'Vui lòng đăng nhập để trò chuyện và nhận tư vấn riêng từ TàGo Stylist AI.',
          requiresAuth: true,
        },
      ]);
      return;
    }

    setIsLoading(true);

    try {
      let res: {
        answer: string;
        category?: string;
        source?: string;
        confidence?: number;
        recommended_products?: RecommendedProduct[];
        quick_replies?: string[];
        chatbot_v2?: boolean;
        turn_id?: string;
      };
      if (imgToSend) {
        res = await httpClient.post('/ai/chat/with-image', {
          message: text,
          image_base64: imgToSend.base64,
          mime_type: imgToSend.mimeType,
        });
      } else {
        res = await httpClient.post('/ai/chat', {
          message: text,
          session_id: sessionId,
        });
      }

      const useV2Formatting = IS_CHATBOT_V2_UI || Boolean(res.chatbot_v2);
      setMessages((prev) => [
        ...prev,
        {
          sender: 'ai',
          text: useV2Formatting ? stripMarkdownForDisplay(res.answer) : res.answer,
          category: res.category,
          source: res.source,
          confidence: res.confidence,
          recommended_products: res.recommended_products,
          quick_replies: useV2Formatting ? res.quick_replies : undefined,
          chatbot_v2: res.chatbot_v2,
          turn_id: res.turn_id,
        },
      ]);
    } catch (err: any) {
      const status = err?.status ?? err?.response?.status;
      if (status === 401) {
        setMessages((prev) => [
          ...prev,
          {
            sender: 'ai',
            text: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để tiếp tục trò chuyện cùng TàGo Stylist AI.',
            requiresAuth: true,
          },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            sender: 'ai',
            text: 'Rất tiếc, kết nối đến Stylist AI đang gián đoạn trong giây lát. Bạn vui lòng thử lại sau ít phút nhé! ✨',
          },
        ]);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const suggestions = [
    { label: 'Dáng cổ che khuyết điểm', text: 'Nên chọn dáng cổ áo dài nào để che khuyết điểm cổ ngắn hoặc đầy đặn?' },
    { label: 'Áo dài cách tân chụp ảnh', text: 'Tư vấn những mẫu áo dài cách tân trẻ trung, lên hình nổi bật nhất?' },
    { label: 'Chọn lụa tơ tằm', text: 'Chất liệu lụa tơ tằm cổ truyền có đặc điểm gì nổi bật khi may áo dài?' },
    { label: 'Chính sách thuê áo', text: 'Bảng giá và thời gian thuê áo dài tại TàGo như thế nào?' },
  ];

  const hasContentToSend = Boolean(input.trim() || selectedImage);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        background: 'linear-gradient(180deg, #FFFFFF 0%, #FAF8F5 100%)',
        fontFamily: 'var(--font-body, system-ui, -apple-system, sans-serif)',
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      {/* Minimalist Glassmorphism Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '14px 20px',
          background: 'rgba(255, 255, 255, 0.88)',
          backdropFilter: 'blur(20px)',
          WebkitBackdropFilter: 'blur(20px)',
          borderBottom: '1px solid rgba(0, 0, 0, 0.06)',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '11px' }}>
          <div
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '50%',
              background: 'linear-gradient(135deg, #1C1917 0%, #3D3535 100%)',
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 2px 8px rgba(0, 0, 0, 0.12)',
              flexShrink: 0,
            }}
          >
            <Sparkles size={16} style={{ color: '#F6D285' }} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span
                style={{
                  fontFamily: 'var(--font-header, "Playfair Display", serif)',
                  fontSize: '14.5px',
                  fontWeight: 600,
                  color: '#1C1917',
                  letterSpacing: '-0.01em',
                }}
              >
                TàGo Stylist
              </span>
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 600,
                  padding: '1px 6px',
                  background: 'rgba(142, 27, 46, 0.08)',
                  color: '#8E1B2E',
                  borderRadius: '999px',
                }}
              >
                AI
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', marginTop: '2px' }}>
              <span
                style={{
                  width: '6px',
                  height: '6px',
                  borderRadius: '50%',
                  background: '#10B981',
                  boxShadow: '0 0 6px rgba(16, 185, 129, 0.6)',
                }}
              />
              <span style={{ fontSize: '11px', color: '#78716C', fontWeight: 500 }}>
                Cố vấn phong cách Di sản
              </span>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {messages.length > 1 && (
            <button
              type="button"
              onClick={handleResetConversation}
              disabled={isLoading}
              title="Cuộc trò chuyện mới"
              aria-label="Cuộc trò chuyện mới"
              style={{
                width: '30px',
                height: '30px',
                borderRadius: '50%',
                background: 'rgba(0, 0, 0, 0.04)',
                border: 'none',
                color: '#57534E',
                cursor: isLoading ? 'not-allowed' : 'pointer',
                opacity: isLoading ? 0.5 : 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 0.2s ease',
              }}
              onMouseEnter={(e) => {
                if (!isLoading) {
                  e.currentTarget.style.background = 'rgba(142, 27, 46, 0.1)';
                  e.currentTarget.style.color = '#8E1B2E';
                }
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = 'rgba(0, 0, 0, 0.04)';
                e.currentTarget.style.color = '#57534E';
              }}
            >
              <RotateCcw size={14} />
            </button>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng cửa sổ tư vấn"
              style={{
                width: '30px',
                height: '30px',
                borderRadius: '50%',
                background: 'rgba(0, 0, 0, 0.04)',
                border: 'none',
                color: '#57534E',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 0.2s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = 'rgba(0, 0, 0, 0.08)';
                e.currentTarget.style.color = '#1C1917';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = 'rgba(0, 0, 0, 0.04)';
                e.currentTarget.style.color = '#57534E';
              }}
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      {/* Conversation Thread */}
      <div
        style={{
          flex: 1,
          padding: '18px 20px',
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
        }}
      >
        {messages.map((msg, idx) => (
          <div
            key={idx}
            style={{
              display: 'flex',
              flexDirection: 'column',
              maxWidth: msg.sender === 'user' ? '82%' : '88%',
              alignSelf: msg.sender === 'user' ? 'flex-end' : 'flex-start',
            }}
          >
            {/* Sender Subtitle for AI */}
            {msg.sender === 'ai' && (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 600,
                  color: '#8B5A2B',
                  letterSpacing: '0.02em',
                  marginBottom: '6px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <span>TàGo Stylist</span>
              </span>
            )}

            {/* Bubble */}
            <div
              style={{
                padding: '13px 17px',
                borderRadius:
                  msg.sender === 'user'
                    ? '18px 18px 4px 18px'
                    : '4px 18px 18px 18px',
                fontSize: '13.5px',
                lineHeight: '1.65',
                wordBreak: 'break-word',
                ...(msg.sender === 'user'
                  ? {
                      background: 'linear-gradient(135deg, #2D1A1E 0%, #1C1917 100%)',
                      color: '#FFFFFF',
                      boxShadow: '0 4px 16px rgba(0, 0, 0, 0.12)',
                    }
                  : {
                      background: '#FFFFFF',
                      color: '#262322',
                      border: '1px solid rgba(0, 0, 0, 0.06)',
                      boxShadow: '0 2px 10px rgba(0, 0, 0, 0.03)',
                    }),
              }}
            >
              {msg.image && (
                <img
                  src={msg.image}
                  alt="Ảnh người dùng"
                  style={{
                    maxWidth: '100%',
                    maxHeight: '170px',
                    borderRadius: '10px',
                    marginBottom: '8px',
                    objectFit: 'cover',
                    display: 'block',
                  }}
                />
              )}
              {msg.sender === 'ai' && (IS_CHATBOT_V2_UI || msg.chatbot_v2)
                ? stripMarkdownForDisplay(msg.text)
                : msg.text}
              {msg.sender === 'ai' && msg.requiresAuth && (
                <div style={{ marginTop: '10px' }}>
                  <button
                    type="button"
                    onClick={handleGoToLogin}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '7px 14px',
                      borderRadius: '999px',
                      border: 'none',
                      background: '#8E1B2E',
                      color: '#FFFFFF',
                      fontSize: '12px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    <LogIn size={13} />
                    <span>Đăng nhập ngay</span>
                  </button>
                </div>
              )}
            </div>

            {/* Recommended Products Carousel Cards */}
            {msg.sender === 'ai' && msg.recommended_products && msg.recommended_products.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '12px', width: '100%' }}>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 600,
                    color: '#8E1B2E',
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                  }}
                >
                  Gợi ý trang phục phù hợp:
                </span>
                <div style={{ display: 'flex', gap: '10px', overflowX: 'auto', paddingBottom: '4px' }}>
                  {(IS_CHATBOT_V2_UI || msg.chatbot_v2
                    ? msg.recommended_products.slice(0, 3)
                    : msg.recommended_products
                  ).map((prod, pIdx) => {
                    const rawImg = prod.image_url || prod.images?.[0];
                    const showV2Card = IS_CHATBOT_V2_UI || msg.chatbot_v2;
                    return (
                    <div
                      key={prod._id || prod.id || pIdx}
                      style={{
                        flexShrink: 0,
                        width: '154px',
                        background: '#FFFFFF',
                        border: '1px solid rgba(0, 0, 0, 0.08)',
                        borderRadius: '14px',
                        overflow: 'hidden',
                        display: 'flex',
                        flexDirection: 'column',
                        boxShadow: '0 3px 12px rgba(0, 0, 0, 0.04)',
                        transition: 'transform 0.2s ease, box-shadow 0.2s ease',
                      }}
                    >
                      <div style={{ height: '94px', background: '#F5F2EF', position: 'relative' }}>
                        {rawImg && (
                          <img
                            src={getMediaUrl(rawImg)}
                            alt={prod.name}
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).style.display = 'none';
                            }}
                          />
                        )}
                        <span
                          style={{
                            position: 'absolute',
                            bottom: '5px',
                            right: '5px',
                            padding: '2px 6px',
                            background: 'rgba(28, 25, 23, 0.85)',
                            backdropFilter: 'blur(4px)',
                            fontSize: '9.5px',
                            color: '#FFFFFF',
                            fontWeight: 600,
                            borderRadius: '6px',
                          }}
                        >
                          {prod.basePrice
                            ? `${prod.basePrice.toLocaleString('vi-VN')}đ${showV2Card ? '/ngày' : ''}`
                            : 'Liên hệ'}
                        </span>
                      </div>
                      <div style={{ padding: '8px 10px', flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                        <div>
                          <h5
                            style={{
                              fontFamily: 'var(--font-header, serif)',
                              fontSize: '12px',
                              fontWeight: 600,
                              color: '#1C1917',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              margin: 0,
                            }}
                          >
                            {prod.name}
                          </h5>
                          {showV2Card && prod.storeName && (
                            <p
                              style={{
                                fontSize: '10px',
                                color: '#8B5A2B',
                                fontWeight: 500,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                margin: '2px 0 0',
                              }}
                            >
                              {prod.storeName}
                            </p>
                          )}
                          <p
                            style={{
                              fontSize: '10px',
                              color: '#78716C',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              margin: '2px 0 0',
                            }}
                          >
                            {showV2Card && typeof prod.depositAmount === 'number' && prod.depositAmount > 0
                              ? `Cọc: ${prod.depositAmount.toLocaleString('vi-VN')}đ`
                              : prod.materials?.join(', ') || 'Lụa tơ tằm'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const productId = prod._id || prod.id;
                            if (prod.url) {
                              navigate(prod.url);
                            } else if (productId) {
                              navigate(`/rentals/${encodeURIComponent(String(productId))}`);
                            } else {
                              navigate('/rentals');
                            }
                            onClose?.();
                          }}
                          style={{
                            marginTop: '8px',
                            width: '100%',
                            padding: '5px 0',
                            background: '#1C1917',
                            color: '#FFFFFF',
                            fontSize: '10px',
                            fontWeight: 600,
                            borderRadius: '7px',
                            border: 'none',
                            cursor: 'pointer',
                            textAlign: 'center',
                            transition: 'all 0.2s ease',
                          }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.background = '#8E1B2E';
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.background = '#1C1917';
                          }}
                        >
                          {showV2Card ? 'Xem chi tiết' : 'Chi tiết'}
                        </button>
                      </div>
                    </div>
                  );})}
                </div>
              </div>
            )}

            {/* Quick replies for V2 */}
            {msg.sender === 'ai' && (IS_CHATBOT_V2_UI || msg.chatbot_v2) && msg.quick_replies && msg.quick_replies.length > 0 && idx === messages.length - 1 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
                {msg.quick_replies.map((qr, qIdx) => (
                  <button
                    key={qIdx}
                    type="button"
                    disabled={isLoading}
                    onClick={() => handleSend(qr)}
                    style={{
                      padding: '4px 10px',
                      background: '#FFFFFF',
                      border: '1px solid rgba(142, 27, 46, 0.25)',
                      color: '#8E1B2E',
                      fontSize: '11px',
                      fontWeight: 500,
                      borderRadius: '999px',
                      cursor: isLoading ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {qr}
                  </button>
                ))}
              </div>
            )}

            {/* Smart badges for AI answers */}
            {msg.sender === 'ai' && (msg.category || msg.source) && (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: '6px',
                  marginTop: '8px',
                  fontSize: '10px',
                  lineHeight: 1.2,
                  color: '#78716C',
                }}
              >
                {msg.category && msg.category !== 'general' && (
                  <span
                    style={{
                      padding: '4px 8px',
                      background: 'rgba(0, 0, 0, 0.04)',
                      borderRadius: '999px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                    }}
                  >
                    <Cpu size={10} style={{ flexShrink: 0 }} />
                    <span>
                      {IS_CHATBOT_V2_UI || msg.chatbot_v2
                        ? getCategoryBadgeLabel(msg.category)
                        : msg.category.toUpperCase()}
                    </span>
                  </span>
                )}
                {msg.source && (
                  <span
                    style={{
                      padding: '4px 8px',
                      borderRadius: '999px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                      background: msg.source === 'gemini_learned' ? 'rgba(16, 185, 129, 0.08)' : 'rgba(0, 0, 0, 0.04)',
                      color: msg.source === 'gemini_learned' ? '#065F46' : '#78716C',
                    }}
                  >
                    <Brain size={10} style={{ flexShrink: 0 }} />
                    <span>
                      {IS_CHATBOT_V2_UI || msg.chatbot_v2
                        ? getSourceBadgeLabel(msg.source)
                        : msg.source === 'gemini_learned'
                          ? 'GEMINI'
                          : 'TRI THỨC TAGO'}
                    </span>
                  </span>
                )}
                {(IS_CHATBOT_V2_UI || msg.chatbot_v2) && msg.turn_id && (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      marginLeft: 'auto',
                      flexShrink: 0,
                    }}
                  >
                    <button
                      type="button"
                      title="Hữu ích"
                      disabled={Boolean(msg.feedback)}
                      onClick={async () => {
                        setMessages((prev) => prev.map((m, i) => (i === idx ? { ...m, feedback: 'up' } : m)));
                        try {
                          await httpClient.post('/ai/chat/feedback', {
                            turn_id: msg.turn_id,
                            rating: 'up',
                            source: msg.source,
                            category: msg.category,
                          });
                        } catch {
                          // non-blocking
                        }
                      }}
                      style={{
                        border: 'none',
                        background: msg.feedback === 'up' ? 'rgba(16, 185, 129, 0.14)' : 'transparent',
                        color: msg.feedback === 'up' ? '#059669' : '#78716C',
                        borderRadius: '6px',
                        padding: '2px 4px',
                        cursor: msg.feedback ? 'default' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                      }}
                    >
                      <ThumbsUp size={11} />
                    </button>
                    <button
                      type="button"
                      title="Chưa phù hợp"
                      disabled={Boolean(msg.feedback)}
                      onClick={() => setPendingDownIdx(idx)}
                      style={{
                        border: 'none',
                        background: msg.feedback === 'down' ? 'rgba(220, 38, 38, 0.12)' : 'transparent',
                        color: msg.feedback === 'down' ? '#DC2626' : '#78716C',
                        borderRadius: '6px',
                        padding: '2px 4px',
                        cursor: msg.feedback ? 'default' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                      }}
                    >
                      <ThumbsDown size={11} />
                    </button>
                  </span>
                )}
              </div>
            )}
            {msg.sender === 'ai' && pendingDownIdx === idx && !msg.feedback && msg.turn_id && (
              <div
                style={{
                  marginTop: '6px',
                  padding: '8px 10px',
                  background: '#FAF8F5',
                  border: '1px solid rgba(0, 0, 0, 0.08)',
                  borderRadius: '10px',
                  fontSize: '11px',
                  color: '#44403C',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                <span>Lý do chưa hài lòng &amp; có đồng ý gửi kèm nội dung lượt chat này không?</span>
                <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                  {(
                    [
                      { id: 'wrong_info', label: 'Sai thông tin' },
                      { id: 'tone', label: 'Giọng điệu' },
                      { id: 'other', label: 'Khác' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDownReason(opt.id)}
                      style={{
                        padding: '2px 7px',
                        borderRadius: '999px',
                        border: downReason === opt.id ? '1px solid #8E1B2E' : '1px solid #D6D3D1',
                        background: downReason === opt.id ? 'rgba(142, 27, 46, 0.1)' : '#FFFFFF',
                        color: downReason === opt.id ? '#8E1B2E' : '#57534E',
                        fontSize: '10px',
                        cursor: 'pointer',
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={async () => {
                      const prevUserMsg = [...messages.slice(0, idx)].reverse().find((m) => m.sender === 'user');
                      setPendingDownIdx(null);
                      setMessages((prev) => prev.map((m, i) => (i === idx ? { ...m, feedback: 'down' } : m)));
                      try {
                        await httpClient.post('/ai/chat/feedback', {
                          turn_id: msg.turn_id,
                          rating: 'down',
                          reason: downReason,
                          source: msg.source,
                          category: msg.category,
                          consent_send_content: true,
                          question: prevUserMsg?.text || '',
                          answer: msg.text,
                        });
                      } catch {
                        // non-blocking
                      }
                    }}
                    style={{
                      padding: '3px 8px',
                      background: '#8E1B2E',
                      color: '#FFFFFF',
                      border: 'none',
                      borderRadius: '6px',
                      fontSize: '10.5px',
                      cursor: 'pointer',
                    }}
                  >
                    Đồng ý gửi kèm
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setPendingDownIdx(null);
                      setMessages((prev) => prev.map((m, i) => (i === idx ? { ...m, feedback: 'down' } : m)));
                      try {
                        await httpClient.post('/ai/chat/feedback', {
                          turn_id: msg.turn_id,
                          rating: 'down',
                          reason: downReason,
                          source: msg.source,
                          category: msg.category,
                          consent_send_content: false,
                        });
                      } catch {
                        // non-blocking
                      }
                    }}
                    style={{
                      padding: '3px 8px',
                      background: '#E7E5E4',
                      color: '#1C1917',
                      border: 'none',
                      borderRadius: '6px',
                      fontSize: '10.5px',
                      cursor: 'pointer',
                    }}
                  >
                    Chỉ gửi đánh giá
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}

        {isLoading && (
          <div
            style={{
              alignSelf: 'flex-start',
              display: 'flex',
              gap: '5px',
              alignItems: 'center',
              padding: '12px 16px',
              background: '#FFFFFF',
              border: '1px solid rgba(0, 0, 0, 0.06)',
              borderRadius: '4px 18px 18px 18px',
              boxShadow: '0 2px 8px rgba(0, 0, 0, 0.03)',
            }}
          >
            <span
              style={{
                width: '6px',
                height: '6px',
                background: '#8E1B2E',
                borderRadius: '50%',
                display: 'inline-block',
                animation: 'vh-ripple-pulse 1.4s infinite ease-in-out',
                animationDelay: '0ms',
              }}
            />
            <span
              style={{
                width: '6px',
                height: '6px',
                background: '#8E1B2E',
                borderRadius: '50%',
                display: 'inline-block',
                animation: 'vh-ripple-pulse 1.4s infinite ease-in-out',
                animationDelay: '180ms',
              }}
            />
            <span
              style={{
                width: '6px',
                height: '6px',
                background: '#8E1B2E',
                borderRadius: '50%',
                display: 'inline-block',
                animation: 'vh-ripple-pulse 1.4s infinite ease-in-out',
                animationDelay: '360ms',
              }}
            />
            <span style={{ fontSize: '11.5px', color: '#78716C', marginLeft: '6px' }}>
              Đang soạn câu trả lời...
            </span>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Suggested Prompts - Minimalist Floating Pills */}
      {isAuthenticated && messages.length === 1 && (
        <div
          style={{
            padding: '4px 18px 10px',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '7px',
          }}
        >
          {suggestions.map((s, idx) => (
            <button
              key={idx}
              onClick={() => handleSend(s.text)}
              style={{
                padding: '6px 12px',
                background: '#FFFFFF',
                border: '1px solid rgba(0, 0, 0, 0.08)',
                fontSize: '11.5px',
                fontWeight: 500,
                color: '#44403C',
                borderRadius: '999px',
                cursor: 'pointer',
                transition: 'all 0.2s ease',
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                boxShadow: '0 1px 3px rgba(0, 0, 0, 0.02)',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = '#8E1B2E';
                e.currentTarget.style.color = '#8E1B2E';
                e.currentTarget.style.transform = 'translateY(-1px)';
                e.currentTarget.style.boxShadow = '0 3px 8px rgba(142, 27, 46, 0.1)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = 'rgba(0, 0, 0, 0.08)';
                e.currentTarget.style.color = '#44403C';
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.boxShadow = '0 1px 3px rgba(0, 0, 0, 0.02)';
              }}
            >
              <Sparkles size={11} style={{ color: '#8E1B2E', opacity: 0.7 }} />
              <span>{s.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Image Preview Tag */}
      {selectedImage && (
        <div
          style={{
            padding: '6px 18px 8px',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
          }}
        >
          <div
            style={{
              position: 'relative',
              width: '42px',
              height: '42px',
              borderRadius: '8px',
              overflow: 'hidden',
              border: '1px solid rgba(0, 0, 0, 0.12)',
              boxShadow: '0 2px 6px rgba(0, 0, 0, 0.08)',
              flexShrink: 0,
            }}
          >
            <img src={selectedImage.previewUrl} alt="Đã chọn" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            <button
              type="button"
              onClick={handleRemoveImage}
              style={{
                position: 'absolute',
                top: '2px',
                right: '2px',
                padding: '2px',
                background: 'rgba(0, 0, 0, 0.7)',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '50%',
                cursor: 'pointer',
                display: 'flex',
              }}
            >
              <X size={9} />
            </button>
          </div>
          <span style={{ fontSize: '11px', color: '#78716C', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Đã đính kèm ảnh để AI nhận diện
          </span>
        </div>
      )}

      {/* Modern Capsule Input Bar (Apple / Claude style) */}
      <div
        style={{
          padding: '10px 18px 16px',
          background: 'rgba(255, 255, 255, 0.92)',
          backdropFilter: 'blur(20px)',
          WebkitBackdropFilter: 'blur(20px)',
          borderTop: '1px solid rgba(0, 0, 0, 0.05)',
        }}
      >
        {!isAuthenticated ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <p
              style={{
                margin: 0,
                fontSize: '12.5px',
                lineHeight: 1.5,
                color: '#44403C',
                textAlign: 'center',
              }}
            >
              Vui lòng đăng nhập để trò chuyện cùng TàGo Stylist AI và nhận gợi ý trang phục phù hợp.
            </p>
            <button
              type="button"
              onClick={handleGoToLogin}
              style={{
                width: '100%',
                height: '40px',
                borderRadius: '999px',
                border: 'none',
                background: '#8E1B2E',
                color: '#FFFFFF',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                transition: 'opacity 0.2s ease',
              }}
            >
              <LogIn size={15} />
              <span>Đăng nhập để trò chuyện</span>
            </button>
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              background: '#F5F3EF',
              borderRadius: '24px',
              padding: '5px 6px 5px 14px',
              border: '1px solid rgba(0, 0, 0, 0.06)',
              transition: 'all 0.2s ease',
              boxShadow: 'inset 0 1px 2px rgba(0, 0, 0, 0.02)',
            }}
          >
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              accept="image/*"
              style={{ display: 'none' }}
            />

            <input
              type="text"
              placeholder="Hỏi về kiểu dáng hoặc gửi ảnh mẫu..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSend()}
              disabled={isLoading}
              style={{
                flex: 1,
                height: '34px',
                background: 'transparent',
                border: 'none',
                fontSize: '13px',
                color: '#1C1917',
                outline: 'none',
              }}
            />

            {/* Photo attach button */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isLoading}
              title="Đính kèm ảnh mẫu áo dài"
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '50%',
                background: 'transparent',
                border: 'none',
                color: selectedImage ? '#8E1B2E' : '#78716C',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 0.2s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = '#1C1917';
                e.currentTarget.style.background = 'rgba(0, 0, 0, 0.05)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = selectedImage ? '#8E1B2E' : '#78716C';
                e.currentTarget.style.background = 'transparent';
              }}
            >
              <Image size={17} />
            </button>

            {/* Modern Circular Send Button with Up Arrow */}
            <button
              onClick={() => handleSend()}
              disabled={isLoading || !hasContentToSend}
              aria-label="Gửi tin nhắn"
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '50%',
                border: 'none',
                cursor: isLoading || !hasContentToSend ? 'not-allowed' : 'pointer',
                background: hasContentToSend
                  ? 'linear-gradient(135deg, #1C1917 0%, #3D3535 100%)'
                  : 'rgba(0, 0, 0, 0.08)',
                color: hasContentToSend ? '#FFFFFF' : '#A8A29E',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'all 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
                boxShadow: hasContentToSend ? '0 2px 8px rgba(0, 0, 0, 0.2)' : 'none',
              }}
              onMouseEnter={(e) => {
                if (hasContentToSend) {
                  e.currentTarget.style.background = 'linear-gradient(135deg, #8E1B2E 0%, #941B35 100%)';
                  e.currentTarget.style.transform = 'scale(1.05)';
                }
              }}
              onMouseLeave={(e) => {
                if (hasContentToSend) {
                  e.currentTarget.style.background = 'linear-gradient(135deg, #1C1917 0%, #3D3535 100%)';
                  e.currentTarget.style.transform = 'scale(1)';
                }
              }}
            >
              <ArrowUp size={17} strokeWidth={2.4} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default AIChatBot;
