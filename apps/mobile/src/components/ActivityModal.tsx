import type { ComponentProps } from 'react'
import { Modal as NativeModal } from 'react-native'
import { SheetActivity } from '../lib/visible-content'
import { MarkupContext } from './markup/markup-context'

/** Every native modal covers the screen's activity without navigator blur. The drawing
 *  editor is presented by the screen, which iOS refuses while a modal of it is up, so
 *  an image inside a modal offers no drawing. */
export function ActivityModal(props: ComponentProps<typeof NativeModal>) {
  return (
    <SheetActivity visible={props.visible !== false}>
      <MarkupContext value={null}>
        <NativeModal {...props} />
      </MarkupContext>
    </SheetActivity>
  )
}
