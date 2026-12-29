import { type ClassValue, clsx } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

/** The type roles of index.css are font sizes to the merger, so a later size wins. */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [
        { type: ['badge', 'micro', 'secondary', 'primary', 'reading', 'title', 'subject'] },
      ],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
