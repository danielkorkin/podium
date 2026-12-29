'use client'

import { CircleCheckIcon, InfoIcon, OctagonXIcon, TriangleAlertIcon } from 'lucide-react'
import { Toaster as Sonner, type ToasterProps } from 'sonner'
import { useTheme } from '@/app/theme'
import { Spinner } from './spinner'

const Toaster = ({ ...props }: ToasterProps) => {
  // Drive sonner's light/dark from Podium's own ThemeProvider (not next-themes).
  const { mode } = useTheme()

  return (
    <Sonner
      theme={mode}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Spinner size={16} />,
      }}
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border-strong)',
          '--border-radius': 'var(--radius)',
          // Sonner's 356px default is the toast's WIDTH; here it is the
          // container's, and each toast takes fit-content inside it (POD-1159,
          // `.cn-toast` in styles.css). 452px is the measure a 186-character
          // migration summary needs before it reads as a paragraph.
          '--width': '452px',
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: 'cn-toast',
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
