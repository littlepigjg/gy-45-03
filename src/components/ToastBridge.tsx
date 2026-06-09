import { useEffect } from 'react';
import { useToast } from '@/components/Toast';
import { setStoreToastHandlers, useAppStore } from '@/store/useAppStore';

export default function ToastBridge() {
  const toast = useToast();
  const initHistoryManager = useAppStore((s) => s.initHistoryManager);

  useEffect(() => {
    setStoreToastHandlers({
      showSuccess: toast.showSuccess,
      showError: toast.showError,
      showWarning: toast.showWarning,
      showInfo: toast.showInfo,
    });
    initHistoryManager();
  }, [toast, initHistoryManager]);

  return null;
}
