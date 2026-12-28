import { createContext } from 'react'

/**
 * Opens New Task, from the screen that owns the route, for a failed start whose text goes back
 * there (POD-68). Undefined where there is no route to it: "Edit and try again" is not offered.
 */
export const OpenNewTaskContext = createContext<(() => void) | undefined>(undefined)
