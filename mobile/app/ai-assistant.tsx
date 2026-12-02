import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { type Href, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { aiApi } from '@/apis/aiApi';
import { Colors, FontFamily, Radius, Shadow, Spacing } from '@/constants/theme';
import { useAuth } from '@/contexts/AuthContext';
import { useDestination } from '@/contexts/DestinationContext';
import { useToast } from '@/contexts/ToastContext';
import type { AiRecommendedProduct } from '@/types/ai';
import {
  buildAiFollowUpChips,
  buildAiGreetingText,
  buildAiStarterCards,
  type AiStarterCard,
} from '@/utils/aiPrompts';
import { getApiErrorMessage } from '@/utils/apiError';
import { getMediaUrl } from '@/utils/media';
import { buildLoginHref } from '@/utils/navigation';

type ChatMessage = {
  id: string;
  sender: 'USER' | 'AI';
  text: string;
  imageUri?: string;
  category?: string;
  source?: string;
  products?: AiRecommendedProduct[];
};

type SelectedImage = {
  uri: string;
  base64: string;
  mimeType: string;
};

export default function AiAssistantScreen() {
  return <AiAssistant />;
}

function AiAssistant() {
  const params = useLocalSearchParams<{ prompt?: string }>();
  const { isAuthenticated } = useAuth();
  const { show } = useToast();
  const { destination } = useDestination();
  const scrollRef = useRef<ScrollView>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState(params.prompt ?? '');
  const [image, setImage] = useState<SelectedImage | null>(null);
  const [sending, setSending] = useState(false);
  const [showFollowUps, setShowFollowUps] = useState(true);

  const greetingText = useMemo(() => buildAiGreetingText(destination), [destination]);
  const starterCards = useMemo(() => buildAiStarterCards(destination), [destination]);
  const followUpChips = useMemo(() => buildAiFollowUpChips(destination), [destination]);

  useEffect(() => {
    if (typeof params.prompt === 'string' && params.prompt.trim()) {
      setText(params.prompt);
    }
  }, [params.prompt]);

  useEffect(() => {
    if (messages.length === 0 && !sending) return;
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    return () => clearTimeout(timer);
  }, [messages, sending, image]);

  const ensureSignedInForChat = (pendingPrompt?: string) => {
    if (isAuthenticated) return true;
    show('Đăng nhập để trò chuyện và nhận gợi ý cá nhân hóa từ AI Stylist', 'info');
    const returnTo = pendingPrompt
      ? `/ai-assistant?prompt=${encodeURIComponent(pendingPrompt)}`
      : '/ai-assistant';
    router.push(buildLoginHref(returnTo));
    return false;
  };

  const pickImage = async () => {
    if (!ensureSignedInForChat(text.trim() || undefined)) return;
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      show('Cần quyền truy cập thư viện ảnh để gửi ảnh cho AI Stylist', 'error');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.65,
      base64: true,
    });
    if (result.canceled) return;
    const asset = result.assets[0];
    if (asset.fileSize && asset.fileSize > 5 * 1024 * 1024) {
      show('Ảnh cần nhỏ hơn 5MB', 'error');
      return;
    }
    if (!asset.base64) {
      show('Không thể đọc dữ liệu ảnh đã chọn', 'error');
      return;
    }
    setImage({
      uri: asset.uri,
      base64: asset.base64,
      mimeType: asset.mimeType ?? 'image/jpeg',
    });
  };

  const send = async (suggestedText?: string) => {
    const outgoingText = (suggestedText ?? text).trim();
    if ((!outgoingText && !image) || sending) return;
    if (!ensureSignedInForChat(outgoingText || undefined)) return;
    const selectedImage = image;
    const userMessage: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: 'USER',
      text: outgoingText,
      imageUri: selectedImage?.uri,
    };
    setMessages((current) => [...current, userMessage]);
    setText('');
    setImage(null);
    setSending(true);
    try {
      const response = selectedImage
        ? await aiApi.chatWithImage({
            message: outgoingText,
            image_base64: selectedImage.base64,
            mime_type: selectedImage.mimeType,
          })
        : await aiApi.chat(outgoingText);
      setMessages((current) => [
        ...current,
        {
          id: `ai-${Date.now()}`,
          sender: 'AI',
          text: response.answer || 'Mình chưa tìm thấy câu trả lời phù hợp.',
          category: response.category,
          source: response.source,
          products: response.recommended_products ?? [],
        },
      ]);
    } catch (cause) {
      setMessages((current) => [
        ...current,
        {
          id: `error-${Date.now()}`,
          sender: 'AI',
          text: 'TàGo AI Stylist đang tạm thời bận xử lý. Bạn vui lòng thử lại sau giây lát nhé.',
        },
      ]);
      show(getApiErrorMessage(cause, 'Không thể kết nối trợ lý AI'), 'error');
    } finally {
      setSending(false);
    }
  };

  const handleStarterPress = (card: AiStarterCard) => {
    if (card.action === 'PICK_IMAGE') {
      void pickImage();
      return;
    }
    if (card.prompt) {
      void send(card.prompt);
    }
  };

  const handleResetChat = () => {
    setMessages([]);
    setText('');
    setImage(null);
    setShowFollowUps(true);
  };

  const hasConversation = messages.length > 0;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Quay lại"
            onPress={() => router.back()}
            style={styles.roundButton}>
            <Ionicons name="chevron-back" size={21} color="#1B1C1C" />
          </Pressable>
          <View style={styles.assistantMark}>
            <MaterialIcons name="auto-awesome" size={18} color={Colors.white} />
          </View>
          <View style={styles.headerCopy}>
            <Text style={styles.title}>TàGo AI Stylist</Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              Cố vấn Cổ phục & Nhiếp ảnh · {destination.shortName}
            </Text>
          </View>
          {hasConversation ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cuộc trò chuyện mới"
              onPress={handleResetChat}
              style={styles.roundButton}>
              <Ionicons name="refresh-outline" size={18} color="#1B1C1C" />
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => router.push('/virtual-tryon' as Href)}
            style={styles.tryOnPill}>
            <Ionicons name="camera-outline" size={14} color={Colors.primary} />
            <Text style={styles.tryOnPillText}>Thử đồ AI</Text>
          </Pressable>
        </View>

        <ScrollView
          ref={scrollRef}
          style={styles.messagesScroll}
          contentContainerStyle={[
            styles.messages,
            !hasConversation && styles.welcomeScrollContent,
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {!hasConversation ? (
            <View style={styles.welcomeWrap}>
              {/* Compact Welcome Hero */}
              <View style={styles.welcomeHeroCard}>
                <View style={styles.welcomeHeroRow}>
                  <View style={styles.welcomeAvatar}>
                    <MaterialIcons name="auto-awesome" size={20} color="#FFFFFF" />
                  </View>
                  <View style={styles.welcomeHeroTitleCol}>
                    <Text style={styles.welcomeEyebrow}>TRỢ LÝ PHONG CÁCH 24/7</Text>
                    <Text style={styles.welcomeHeading}>Chào bạn, mình giúp gì nào?</Text>
                  </View>
                </View>
                <Text style={styles.welcomeDesc}>{greetingText}</Text>
              </View>

              {/* Compact 2x2 Starter Prompt Grid */}
              <View style={styles.starterSection}>
                <Text style={styles.sectionLabel}>GỢI Ý CÂU HỎI NHANH</Text>
                <View style={styles.starterGrid}>
                  {starterCards.map((card) => (
                    <Pressable
                      key={card.id}
                      accessibilityRole="button"
                      accessibilityLabel={card.title}
                      onPress={() => handleStarterPress(card)}
                      style={({ pressed }) => [
                        styles.starterCard,
                        pressed && styles.starterCardPressed,
                      ]}>
                      <View
                        style={[
                          styles.starterIconCircle,
                          { backgroundColor: card.accentBg },
                        ]}>
                        <Ionicons name={card.icon} size={16} color={card.accentColor} />
                      </View>
                      <Text style={styles.starterTitle} numberOfLines={1}>
                        {card.title}
                      </Text>
                      <Text style={styles.starterSub} numberOfLines={2}>
                        {card.subtitle}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              {/* Quick Shortcuts to Other AI Tools */}
              <View style={styles.aiShortcutRow}>
                <Pressable
                  style={styles.aiShortcutBtn}
                  onPress={() => router.push('/virtual-tryon' as Href)}>
                  <Ionicons name="sparkles-outline" size={14} color={Colors.primary} />
                  <Text style={styles.aiShortcutText}>Thử đồ ảo 2D</Text>
                </Pressable>
                <Pressable
                  style={styles.aiShortcutBtn}
                  onPress={() => router.push('/visual-search' as Href)}>
                  <Ionicons name="camera-outline" size={14} color={Colors.primary} />
                  <Text style={styles.aiShortcutText}>Tìm áo bằng ảnh</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <>
              {messages.map((message) => (
                <MessageBubble key={message.id} message={message} />
              ))}
              {sending && (
                <View style={[styles.bubble, styles.aiBubble, styles.thinking]}>
                  <ActivityIndicator size="small" color={Colors.primary} />
                  <Text style={styles.thinkingText}>AI Stylist đang phân tích...</Text>
                </View>
              )}
            </>
          )}
        </ScrollView>

        {/* Ultra-compact Follow-Up Suggestion Strip (fixed height, never stretches) */}
        {hasConversation && !sending && showFollowUps && (
          <View style={styles.followUpWrap}>
            <ScrollView
              horizontal
              style={styles.followUpScroll}
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.followUpContent}>
              {followUpChips.map((chip) => (
                <Pressable
                  key={chip.label}
                  onPress={() => void send(chip.prompt)}
                  style={({ pressed }) => [
                    styles.followUpChip,
                    pressed && styles.followUpChipPressed,
                  ]}>
                  <Ionicons name="sparkles-outline" size={12} color={Colors.primary} />
                  <Text style={styles.followUpChipText}>{chip.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}

        {image && (
          <View style={styles.imagePreview}>
            <Image source={image.uri} style={styles.previewImage} contentFit="cover" />
            <View style={styles.previewCopy}>
              <Text style={styles.previewTitle}>Ảnh tham khảo của bạn</Text>
              <Text style={styles.previewHint}>AI sẽ phân tích tông màu và bối cảnh ảnh.</Text>
            </View>
            <Pressable
              accessibilityLabel="Bỏ ảnh"
              onPress={() => setImage(null)}
              style={styles.removeImage}>
              <Ionicons name="close" size={16} color={Colors.white} />
            </Pressable>
          </View>
        )}

        <View style={styles.composer}>
          <Pressable
            disabled={sending}
            accessibilityLabel="Chọn ảnh"
            onPress={() => void pickImage()}
            style={styles.attachButton}>
            <Ionicons name="image-outline" size={20} color={Colors.primary} />
          </Pressable>
          {hasConversation ? (
            <Pressable
              disabled={sending}
              accessibilityRole="button"
              accessibilityLabel={showFollowUps ? 'Ẩn gợi ý câu hỏi' : 'Hiện gợi ý câu hỏi'}
              onPress={() => setShowFollowUps((v) => !v)}
              style={[
                styles.promptToggleBtn,
                showFollowUps && styles.promptToggleBtnActive,
              ]}>
              <Ionicons
                name={showFollowUps ? 'bulb' : 'bulb-outline'}
                size={19}
                color={showFollowUps ? '#FFFFFF' : Colors.primary}
              />
            </Pressable>
          ) : null}
          <TextInput
            value={text}
            onChangeText={setText}
            editable={!sending}
            multiline
            maxLength={1000}
            placeholder="Hỏi về kiểu dáng cổ phục, size, địa điểm chụp..."
            placeholderTextColor="#8F8E8E"
            style={styles.input}
          />
          <Pressable
            disabled={sending || (!text.trim() && !image)}
            accessibilityLabel="Gửi"
            onPress={() => void send()}
            style={[
              styles.sendButton,
              (sending || (!text.trim() && !image)) && styles.disabled,
            ]}>
            <Ionicons name="send" size={17} color={Colors.white} />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function MessageBubble({ message }: { message: ChatMessage }) {
  const mine = message.sender === 'USER';
  return (
    <View style={[styles.messageBlock, mine ? styles.mineBlock : styles.aiBlock]}>
      <View style={[styles.bubble, mine ? styles.userBubble : styles.aiBubble]}>
        {message.imageUri && (
          <Image source={message.imageUri} style={styles.messageImage} contentFit="cover" />
        )}
        {!!message.text && (
          <Text style={[styles.messageText, mine && styles.userText]}>{message.text}</Text>
        )}
      </View>
      {!mine && !!message.products?.length && (
        <View style={styles.recommendations}>
          <Text style={styles.recommendationLabel}>CỔ PHỤC ĐƯỢC GỢI Ý CHO BẠN</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.productRow}>
            {message.products.map((product) => (
              <Pressable
                key={product._id}
                onPress={() => router.push(`/product/${product._id}` as Href)}
                style={styles.productCard}>
                {product.images?.[0] ? (
                  <Image
                    source={getMediaUrl(product.images[0])}
                    style={styles.productImage}
                    contentFit="cover"
                  />
                ) : (
                  <View style={styles.productImageFallback}>
                    <Ionicons name="sparkles-outline" size={22} color={Colors.primary} />
                  </View>
                )}
                <Text numberOfLines={2} style={styles.productName}>
                  {product.name}
                </Text>
                {product.basePrice != null && (
                  <Text style={styles.productPrice}>
                    {new Intl.NumberFormat('vi-VN').format(product.basePrice)}đ/ngày
                  </Text>
                )}
                <Text style={styles.detailLink}>Xem chi tiết ›</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}
      {!mine && message.category && message.category !== 'general' && (
        <Text style={styles.meta}>Chủ đề: {message.category.replaceAll('_', ' ')}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FBF9F9' },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#EFECEB',
    backgroundColor: '#FFFFFF',
  },
  roundButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#EFECEB',
    backgroundColor: '#FBF9F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  assistantMark: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: { flex: 1 },
  title: { fontFamily: FontFamily.display, fontSize: 18, color: '#1B1C1C' },
  subtitle: { fontFamily: FontFamily.body, fontSize: 10.5, color: '#8F8E8E', marginTop: 1 },
  tryOnPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FFF0F3',
    borderWidth: 1,
    borderColor: '#FFD9E2',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  tryOnPillText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 10.5,
    color: Colors.primary,
  },
  messagesScroll: { flex: 1 },
  messages: { padding: Spacing.lg, paddingBottom: 20, gap: 14 },
  welcomeScrollContent: {
    flexGrow: 1,
    justifyContent: 'space-between',
    paddingBottom: 16,
  },
  welcomeWrap: {
    gap: 16,
  },
  welcomeHeroCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: '#F3DCE3',
    gap: 10,
    ...Shadow,
  },
  welcomeHeroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  welcomeAvatar: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  welcomeHeroTitleCol: {
    flex: 1,
    gap: 2,
  },
  welcomeEyebrow: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 9.5,
    letterSpacing: 0.7,
    color: Colors.primary,
  },
  welcomeHeading: {
    fontFamily: FontFamily.displayBold,
    fontSize: 17,
    color: '#1E1418',
  },
  welcomeDesc: {
    fontFamily: FontFamily.body,
    fontSize: 12.5,
    lineHeight: 19,
    color: '#5C474F',
  },
  starterSection: {
    gap: 8,
  },
  sectionLabel: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 10,
    letterSpacing: 0.6,
    color: '#8C7A82',
    paddingHorizontal: 2,
  },
  starterGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
  },
  starterCard: {
    width: '48.5%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: '#EFE6EA',
    gap: 6,
    ...Shadow,
  },
  starterCardPressed: {
    opacity: 0.9,
    transform: [{ scale: 0.98 }],
    borderColor: '#F3C4D5',
  },
  starterIconCircle: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  starterTitle: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 12.5,
    color: '#1E1418',
  },
  starterSub: {
    fontFamily: FontFamily.body,
    fontSize: 11,
    lineHeight: 15.5,
    color: '#6E5A62',
  },
  aiShortcutRow: {
    flexDirection: 'row',
    gap: 8,
  },
  aiShortcutBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 38,
    borderRadius: Radius.pill,
    backgroundColor: '#FFF5F8',
    borderWidth: 1,
    borderColor: '#F3C4D5',
  },
  aiShortcutText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 11.5,
    color: Colors.primary,
  },
  messageBlock: { maxWidth: '88%', gap: 7 },
  mineBlock: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  aiBlock: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  bubble: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 18,
    overflow: 'hidden',
  },
  userBubble: { backgroundColor: Colors.primary, borderBottomRightRadius: 4 },
  aiBubble: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#EFECEB',
    borderTopLeftRadius: 4,
    ...Shadow,
  },
  messageText: { fontFamily: FontFamily.body, fontSize: 13, lineHeight: 20, color: '#1B1C1C' },
  userText: { color: Colors.white },
  messageImage: { width: 220, height: 160, borderRadius: 12, marginBottom: 9 },
  thinking: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    marginBottom: 4,
  },
  thinkingText: { fontFamily: FontFamily.bodyMedium, fontSize: 11.5, color: '#5F5E5E' },
  followUpWrap: {
    flexShrink: 0,
    paddingTop: 6,
    paddingBottom: 6,
    backgroundColor: '#FBF9F9',
    borderTopWidth: 1,
    borderTopColor: '#F3EAEF',
  },
  followUpScroll: {
    flexGrow: 0,
  },
  followUpContent: {
    paddingHorizontal: Spacing.lg,
    gap: 8,
    alignItems: 'center',
  },
  followUpChip: {
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 12,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: '#FFD9E2',
    backgroundColor: '#FFF0F3',
  },
  followUpChipPressed: {
    opacity: 0.85,
  },
  followUpChipText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 11.5,
    color: Colors.primary,
  },
  imagePreview: {
    marginHorizontal: Spacing.lg,
    marginBottom: 8,
    padding: 9,
    borderWidth: 1,
    borderColor: '#EFECEB',
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  previewImage: { width: 52, height: 52, borderRadius: 10 },
  previewCopy: { flex: 1 },
  previewTitle: { fontFamily: FontFamily.bodyBold, fontSize: 12, color: '#1B1C1C' },
  previewHint: { fontFamily: FontFamily.body, fontSize: 10.5, color: '#5F5E5E', marginTop: 2 },
  removeImage: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#EFECEB',
    backgroundColor: '#FFFFFF',
  },
  attachButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFF0F3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  promptToggleBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFF0F3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  promptToggleBtnActive: {
    backgroundColor: Colors.primary,
  },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 105,
    borderWidth: 1,
    borderColor: '#EFECEB',
    borderRadius: 16,
    backgroundColor: '#FBF9F9',
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontFamily: FontFamily.body,
    fontSize: 12.5,
    color: '#1B1C1C',
  },
  sendButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.45 },
  recommendations: { width: 310, paddingTop: 4 },
  recommendationLabel: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 9,
    letterSpacing: 0.6,
    color: Colors.primary,
    marginBottom: 7,
  },
  productRow: { gap: 10, paddingRight: 12 },
  productCard: {
    width: 148,
    borderWidth: 1,
    borderColor: '#EFECEB',
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    ...Shadow,
  },
  productImage: { width: '100%', height: 100 },
  productImageFallback: {
    width: '100%',
    height: 100,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFF0F3',
  },
  productName: {
    minHeight: 38,
    paddingHorizontal: 10,
    paddingTop: 8,
    fontFamily: FontFamily.bodyBold,
    fontSize: 11.5,
    lineHeight: 16,
    color: '#1B1C1C',
  },
  productPrice: {
    paddingHorizontal: 10,
    fontFamily: FontFamily.bodyBold,
    fontSize: 12,
    color: Colors.primary,
    marginTop: 2,
  },
  detailLink: {
    padding: 10,
    fontFamily: FontFamily.bodyBold,
    fontSize: 10.5,
    color: Colors.primary,
  },
  meta: {
    fontFamily: FontFamily.body,
    fontSize: 9.5,
    color: '#8F8E8E',
    paddingHorizontal: 4,
    textTransform: 'capitalize',
  },
});
