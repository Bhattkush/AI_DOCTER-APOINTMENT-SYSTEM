import { CircleCheck, X } from 'lucide-react'
import { createContext, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'

const ToastContext = createContext<(message: string) => void>(() => {})
export const useToast = () => useContext(ToastContext)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string } | null>(null)
  useEffect(() => {
    if (!toast) return
    const timeout = window.setTimeout(() => setToast(null), 5000)
    return () => window.clearTimeout(timeout)
  }, [toast])
  return <ToastContext.Provider value={message => setToast({ message })}>{children}
    <div className="toast-region" role="status" aria-live="polite">{toast && <div className="toast"><CircleCheck size={19} aria-hidden="true" /><span>{toast.message}</span><button type="button" aria-label="Dismiss message" onClick={() => setToast(null)}><X size={17} /></button></div>}</div>
  </ToastContext.Provider>
}
