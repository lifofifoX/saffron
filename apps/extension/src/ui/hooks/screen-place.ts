import { createContext } from 'preact'
import { useContext } from 'preact/hooks'
import type { ScreenPlace } from '../stores/navigation'

// Every screen but Home is on the page only while it is in front, so that is what a component
// reads unless Home, kept behind another screen, says otherwise.
export const ScreenPlaceContext = createContext<ScreenPlace>('front')

export function useScreenPlace(): ScreenPlace {
  return useContext(ScreenPlaceContext)
}
