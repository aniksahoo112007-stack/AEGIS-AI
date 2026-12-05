import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CheckCheck, X } from 'lucide-react';
const ToastContext = createContext<(message: string) => void>(() => undefined);
export const useToast = () => useContext(ToastContext);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [messages, setMessages] = useState<{ id: string; text: string }[]>([]);
  const notify = useCallback((message: string) => setMessages(values => [...values.slice(-2), { id: crypto.randomUUID(), text: message }]), []);
  const dismiss = useCallback((id: string) => setMessages(values => values.filter(message => message.id !== id)), []);
  const context = useMemo(() => notify, [notify]);
  return <ToastContext.Provider value={context}>{children}<div className="toast-region" aria-label="Operation feedback">{messages.map(message => <Toast key={message.id} message={message.text} dismiss={() => dismiss(message.id)}/>)}</div></ToastContext.Provider>;
}
function Toast({ message, dismiss }: { message: string; dismiss(): void }) {
  useEffect(() => { const timer = window.setTimeout(dismiss, 6000); return () => window.clearTimeout(timer); }, [dismiss]);
  return <div className="operation-toast" role="status"><CheckCheck size={18}/><span>{message}</span><button className="icon-button" aria-label="Dismiss notification" onClick={dismiss}><X size={14}/></button></div>;
}
