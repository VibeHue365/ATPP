import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { TagoAlertHost } from '@/components/ui/TagoAlertModal';
import { Colors, FontFamily, Radius, Shadow } from '@/constants/theme';

type Tone = 'success' | 'error' | 'info';

interface Value {
  show: (message: string, tone?: Tone) => void;
}

const Context = createContext<Value | null>(null);

export function ToastProvider({ children }: PropsWithChildren) {
  const [toast, setToast] = useState<{ message: string; tone: Tone } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const show = useCallback((message: string, tone: Tone = 'info') => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setToast({ message, tone });
    timerRef.current = setTimeout(() => {
      setToast(null);
      timerRef.current = null;
    }, 3000);
  }, []);
  const value = useMemo(() => ({ show }), [show]);

  return (
    <Context.Provider value={value}>
      {children}
      <TagoAlertHost />
      {toast && (
        <View pointerEvents="none" style={[s.toast, s[toast.tone]]}>
          <Text style={s.text}>{toast.message}</Text>
        </View>
      )}
    </Context.Provider>
  );
}

export function useToast() {
  const value = useContext(Context);
  if (!value) throw new Error('useToast must be used inside ToastProvider');
  return value;
}

const s = StyleSheet.create({
  toast: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 90,
    padding: 14,
    borderRadius: Radius.md,
    ...Shadow,
  },
  success: { backgroundColor: Colors.success },
  error: { backgroundColor: Colors.error },
  info: { backgroundColor: Colors.text },
  text: {
    fontFamily: FontFamily.bodyMedium,
    fontSize: 13,
    color: Colors.white,
    textAlign: 'center',
  },
});
